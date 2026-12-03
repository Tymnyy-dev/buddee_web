import {useEffect, useImperativeHandle, useRef, useState} from 'react';

import {isDriverOrders} from '@/features/driver/api/driver-orders';
import type {Ref} from 'react';
import type {DriverOrder} from '@/features/driver/api/driver-orders';

import {hasOfferDeadlinePassed, readOrStartOfferDeadline} from './driver-offer-timer';
import {DriverOrderCard} from './driver-order-card';
import {useDriverReplay} from './use-driver-replay';
import styles from './home-screen.module.css';

const endpoint = `${process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? ''}/api/driver/orders`;

const refreshIntervalMs = 5000;
const timeoutRetryMs = 5000;

type TimedOrder = DriverOrder & {deadline?: number};

function splitOffers<T extends DriverOrder>(orders: T[]) {
  const offers = orders.filter((order) => order.offerId != null);
  return {
    recommended: offers
      .filter((order) => (order.profitability?.score ?? 0) >= 76)
      .sort((a, b) => b.profitability!.score - a.profitability!.score),
    ordinary: offers
      .filter((order) => (order.profitability?.score ?? 0) < 76),
  };
}

function postOfferAction(
  token: string,
  order: DriverOrder,
  action: 'accept' | 'hide',
  price?: number,
) {
  return fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({orderId: order.id, offerId: order.offerId, action, price}),
  });
}

export type VoiceOffer = Pick<DriverOrder, 'id' | 'pickup' | 'destination' | 'offeredPrice'> & {
  offerId: string;
  number: number;
  deadline?: number;
};

export type DriverOrdersHandle = {
  offers(): VoiceOffer[];
  refresh(): void;
  update(offer: VoiceOffer, action: 'accept' | 'hide', price?: number): Promise<string>;
};

/** Shows the latest orders visible to the connected driver. */
export function DriverOrdersFeed({token, active, driverZone, voiceRef}: {
  token: string;
  active: boolean;
  driverZone: number;
  voiceRef?: Ref<DriverOrdersHandle>;
}) {
  const replay = useDriverReplay(endpoint, token);
  const replaying = replay !== null;
  const [orders, setOrders] = useState<TimedOrder[]>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [updatingOffer, setUpdatingOffer] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [now, setNow] = useState(0);
  const deadlines = useRef(new Map<string, number>());
  const expiryAttempts = useRef(new Map<string, number>());
  const currentAction = useRef<string | null>(null);
  const visibleOrders = orders?.filter((order) =>
    order.status !== 'open' ||
    (active && (!order.offerId ||
      (order.deadline ?? Infinity) > now)),
  );
  const {recommended, ordinary} = splitOffers(visibleOrders ?? []);
  const followed = visibleOrders?.filter((order) =>
    order.status !== 'open' || order.respondedPrice != null,
  ) ?? [];
  const groups = [
    {title: 'Рекомендованные', items: recommended},
    {title: 'Другие предложения', items: ordinary},
    {title: 'Отклики и поездки', items: followed},
  ];

  useEffect(() => {
    if (replaying) return;
    let stopped = false;
    function tick() {
      const time = Date.now();
      setNow(time);
      if (!active || !orders) return;
      const {recommended, ordinary} = splitOffers(
        orders.filter((order) => (order.deadline ?? Infinity) > time),
      );
      const started = new Map<string, number>();
      for (const {offerId, deadline} of [...recommended, ...ordinary]) {
        if (offerId && deadline === undefined) {
          const nextDeadline = deadlines.current.get(offerId) ??
            readOrStartOfferDeadline(offerId, time);
          deadlines.current.set(offerId, nextDeadline);
          started.set(offerId, nextDeadline);
        }
      }
      if (started.size > 0) {
        setOrders((previous) => previous?.map((order) => {
          const deadline = order.offerId ? started.get(order.offerId) : undefined;
          return deadline === undefined ? order : {...order, deadline};
        }));
      }
      const expired: Array<{order_id: string; offer_id: string}> = [];
      for (const order of orders) {
        const id = order.offerId;
        if (!id || currentAction.current === id ||
            (order.deadline ?? Infinity) > time ||
            (expiryAttempts.current.get(id) ?? 0) > time) {
          continue;
        }
        expiryAttempts.current.set(id, Infinity);
        expired.push({order_id: order.id, offer_id: id});
        if (expired.length === 1000) break;
      }

      if (expired.length > 0) {
        void fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({action: 'hide', offers: expired}),
        }).then((response) => {
          if (!response.ok) throw new Error('Could not hide timed-out offers');
          for (const {offer_id} of expired) expiryAttempts.current.delete(offer_id);
          if (stopped) return;
          const ids = new Set(expired.map(({offer_id}) => offer_id));
          setOrders((previous) => previous?.filter((item) =>
            !item.offerId || !ids.has(item.offerId),
          ));
          setRefreshVersion((version) => version + 1);
        }).catch(() => {
          const retryAt = Date.now() + timeoutRetryMs;
          for (const {offer_id} of expired) expiryAttempts.current.set(offer_id, retryAt);
        });
      }
    }

    const timer = setInterval(tick, 250);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [active, orders, replaying, token]);

  useEffect(() => {
    if (replaying) return;
    const controller = new AbortController();
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;

    async function refresh() {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({driverZone}),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          setOrders(undefined);
          setError('Сессия недействительна. Подключитесь заново.');
          return;
        }
        if (!response.ok) throw new Error('Order feed unavailable');

        const data: unknown = await response.json();
        if (
          typeof data !== 'object' ||
          data === null ||
          !('orders' in data) ||
          !isDriverOrders(data.orders)
        ) {
          throw new Error('Invalid order feed');
        }
        if (controller.signal.aborted) return;
        if ('replay' in data && data.replay === true) {
          refreshTimer = setTimeout(() => void refresh(), refreshIntervalMs);
          return;
        }
        const receivedAt = Date.now();
        const {recommended, ordinary} = splitOffers(data.orders);
        if (active) {
          for (const {offerId} of [...recommended, ...ordinary]) {
            if (offerId && !deadlines.current.has(offerId)) {
              deadlines.current.set(
                offerId, readOrStartOfferDeadline(offerId, receivedAt),
              );
            }
          }
        }
        setNow(receivedAt);
        setOrders(data.orders.map((order) => ({
          ...order,
          deadline: order.offerId ? deadlines.current.get(order.offerId) : undefined,
        })));
        setError('');
      } catch {
        if (controller.signal.aborted) return;
        setError('Не удалось обновить заказы. Пробуем снова.');
      }
      refreshTimer = setTimeout(() => void refresh(), refreshIntervalMs);
    }

    void refresh();
    return () => {
      controller.abort();
      clearTimeout(refreshTimer);
    };
  }, [token, driverZone, active, refreshVersion, replaying]);

  async function updateOffer(
    order: TimedOrder,
    action: 'accept' | 'hide',
    price?: number,
  ) {
    const {offerId, id: orderId} = order;
    if (!active || !offerId || currentAction.current ||
        (order.deadline !== undefined && hasOfferDeadlinePassed(order.deadline))) {
      return 'Предложение уже недоступно или выполняется другой отклик.';
    }
    currentAction.current = offerId;
    setUpdatingOffer(true);
    setNotice('');
    try {
      const response = await postOfferAction(token, order, action, price);
      if (response.status === 409) {
        const message = 'Предложение уже недоступно.';
        setNotice(message);
        return message;
      } else if (!response.ok) {
        throw new Error('Offer response failed');
      } else {
        if (action === 'accept') {
          setNotice('Отклик отправлен. Ждём подтверждения пассажира.');
          setOrders((previous) => previous?.map((order) =>
            order.id === orderId
              ? {...order, respondedPrice: price ?? order.offeredPrice, offerId: null}
              : order,
          ));
        } else {
          setOrders((previous) => previous?.filter((order) => order.id !== orderId));
        }
        return action === 'accept' ? 'Отклик отправлен.' : 'Заказ скрыт.';
      }
    } catch {
      const message = action === 'hide'
        ? 'Не удалось скрыть заказ. Попробуйте снова.'
        : 'Не удалось отправить отклик. Попробуйте снова.';
      setNotice(message);
      return message;
    } finally {
      currentAction.current = null;
      setUpdatingOffer(false);
      setRefreshVersion((version) => version + 1);
    }
  }

  const numbered = (replaying ? [] : [...recommended, ...ordinary])
    .filter((order): order is TimedOrder & {offerId: string} =>
      active && order.status === 'open' && typeof order.offerId === 'string');
  const numbers = new Map(numbered.map((order, index) => [order.offerId, order.feedNumber ?? index + 1]));
  useImperativeHandle(voiceRef, () => ({
    offers: () => numbered.map((order, index) => ({...order, number: order.feedNumber ?? index + 1}))
      .filter(({deadline}) => deadline === undefined || !hasOfferDeadlinePassed(deadline)),
    refresh: () => setRefreshVersion((version) => version + 1),
    async update(offer, action, price) {
      const current = numbered.find(({id, offerId}) => id === offer.id && offerId === offer.offerId);
      return current
        ? updateOffer(current, action, price)
        : 'Предложение уже недоступно.';
    },
  }));

  if (replay) {
    const details = [
      replay.replay_ts,
      replay.driver_zone != null ? `Зона ${replay.driver_zone}` : undefined,
      replay.radius_m != null ? `Радиус ${replay.radius_m} м` : undefined,
    ].filter(Boolean);
    return (
      <section className={styles.ordersFeed} aria-labelledby="orders-title">
        <h2 id="orders-title">Лента симуляции</h2>
        {details.length > 0 && <p className={styles.feedMessage}>{details.join(' · ')}</p>}
        {replay.orders.length === 0 ? (
          <p className={styles.feedMessage}>
            {replay.replay_ts ? 'Лента пуста.' : 'Ожидаем первый снимок ленты.'}
          </p>
        ) : (
          <ul className={styles.ordersList}>
            {replay.orders.map((order, index) => (
              <DriverOrderCard
                key={order.offerId ?? `${order.id}:${index}`}
                order={order}
                offerNumber={index + 1}
                readOnly
              />
            ))}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section className={styles.ordersFeed} aria-labelledby="orders-title">
      <h2 id="orders-title">Заказы</h2>
      {error && <p role="status" className={`${styles.feedMessage} ${styles.unavailable}`}>{error}</p>}
      {notice && <p role="status" className={styles.feedMessage}>{notice}</p>}
      {!orders && !error && <p role="status" className={styles.feedMessage}>Загружаем заказы…</p>}
      {visibleOrders?.length === 0 && !error && (
        <p className={styles.feedMessage}>
          {active
            ? 'Доступных заказов пока нет.'
            : 'Начните смену, чтобы увидеть открытые заказы.'}
        </p>
      )}
      {groups.some(({items}) => items.length > 0) && (
        <ul className={styles.ordersList}>
          {groups.flatMap(({title, items}) => items.length === 0 ? [] : [
            <li key={title} className={styles.ordersGroup}><h3>{title}</h3></li>,
            ...items.map((order) => {
              const deadline = order.offerId ? order.deadline : undefined;
              return (
                <DriverOrderCard
                  key={order.id}
                  order={order}
                  offerNumber={order.offerId ? numbers.get(order.offerId) : undefined}
                  remainingSeconds={deadline === undefined ? undefined : (deadline - now) / 1000}
                  actionsDisabled={updatingOffer}
                  onAccept={(price) => void updateOffer(order, 'accept', price)}
                  onHide={() => void updateOffer(order, 'hide')}
                />
              );
            }),
          ])}
        </ul>
      )}
    </section>
  );
}
