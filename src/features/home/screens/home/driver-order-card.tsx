import {orderStatusLabel} from '@/features/driver/api/driver-orders';
import type {DriverOrder} from '@/features/driver/api/driver-orders';

import {DriverOrderProfitability} from './driver-order-profitability';
import {DriverBidForm} from './driver-bid-form';
import {DriverOrderPriceScale} from './driver-order-price-scale';
import styles from './driver-order-card.module.css';

const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
});
const decimal = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 1});

function formatDistance(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} м` : `${decimal.format(km)} км`;
}

function OrderTimestamp({createdAt, replayed}: Pick<DriverOrder, 'createdAt' | 'replayed'>) {
  if (!createdAt) return null;
  const created = new Date(createdAt);
  const timeZone = replayed ? 'UTC' : undefined;
  const date = created.toLocaleDateString('ru-RU', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const time = created.toLocaleTimeString('ru-RU', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <time
      className={styles.timestamp}
      dateTime={createdAt}
      title={replayed ? 'Время создания в симуляторе' : 'Время создания заказа'}
    >
      <strong>{time}</strong>
      <span>{date}</span>
    </time>
  );
}

function profitabilityTone(score: number | undefined): string {
  if (score === undefined) return 'unknown';
  if (score <= 25) return 'low';
  if (score <= 50) return 'moderate';
  if (score <= 75) return 'good';
  return 'recommended';
}

/** Presents a priced offer or a compact summary of a sent response. */
export function DriverOrderCard({
  order, offerNumber, remainingSeconds, readOnly, actionsDisabled, onAccept, onHide,
}: {
  order: DriverOrder;
  offerNumber?: number;
  remainingSeconds?: number;
} & ({
  /** Simulated feed: actions appear only when both handlers are given. */
  readOnly: true;
  actionsDisabled?: boolean;
  onAccept?: (price: number) => void;
  onHide?: () => void;
} | {
  readOnly?: false;
  actionsDisabled: boolean;
  onAccept: (price: number) => void;
  onHide: () => void;
})) {
  const proposed = order.respondedPrice ?? order.finalPrice;
  if (proposed !== null) {
    return (
      <li
        className={styles.card}
        data-status={order.status}
        data-tone={profitabilityTone(order.profitability?.score)}
      >
        <div className={styles.compact}>
          <div className={styles.cardHeader}>
            <span className={styles.status}>
              {order.status === 'open'
                ? 'Отклик отправлен'
                : order.status === 'assigned' && order.assignedToDriver === false
                  ? 'Пассажир выбрал водителя'
                  : orderStatusLabel(order.status)}
            </span>
            <OrderTimestamp createdAt={order.createdAt} replayed={order.replayed} />
          </div>
          {order.bidResult && (
            <p className={styles.bidResult} data-result={order.bidResult}>
              {order.assignedToDriver && 'По сравнению ставок: '}
              {order.bidResult === 'received' ? 'Заказ получен' : 'Заказ не получен'}
            </p>
          )}
          <dl className={styles.compactPrices}>
            <div><dt>Предложенная цена</dt><dd>{rubles.format(proposed)}</dd></div>
            <div><dt>Цена пассажира</dt><dd>{rubles.format(order.offeredPrice)}</dd></div>
          </dl>
        </div>
      </li>
    );
  }

  const range = order.bidRangeRub;
  const optimal = order.recommendedBidRub;
  const market = range && optimal != null
    ? {low: range.p25, optimal, high: range.p75}
    : null;
  const tripDistance = order.tripDistanceKm == null
    ? 'Нет данных'
    : `${order.tripDistanceEstimated ? '≈ ' : ''}${formatDistance(order.tripDistanceKm)}`;
  const marketMedian = order.marketMedianRub;

  return (
    <li
        className={styles.card}
        data-status={order.status}
        data-tone={profitabilityTone(order.profitability?.score)}
      >
      <div className={styles.offer}>
        <div className={styles.cardHeader}>
          <span className={styles.status}>{orderStatusLabel(order.status)}</span>
          {offerNumber !== undefined && <span>Заказ №{offerNumber}</span>}
          <OrderTimestamp createdAt={order.createdAt} replayed={order.replayed} />
        </div>
        <DriverOrderPriceScale price={order.offeredPrice} market={market} />
        {marketMedian != null && (
          <p className={styles.marketMedian}>
            Рыночный ориентир {rubles.format(marketMedian)}
          </p>
        )}
      </div>

      <DriverOrderProfitability
        profitability={order.profitability}
        pending={order.pricingPending}
      />

      <div className={styles.routeRow}>
        <dl className={styles.route} aria-label="Маршрут">
          <div className={styles.pickup}>
            <dt>Откуда</dt>
            <dd>{order.pickup}</dd>
          </div>
          <div className={styles.destination}>
            <dt>Куда</dt>
            <dd>{order.destination}</dd>
          </div>
        </dl>
        <div className={styles.tripDistance}>
          <span>Поездка</span>
          <strong>{tripDistance}</strong>
        </div>
      </div>
      {readOnly && order.distanceKm != null && (
        <div className={styles.offerDetails}>
          <span>{formatDistance(order.distanceKm)} до зоны подачи</span>
        </div>
      )}
      {readOnly && onAccept && onHide && (
        <div className={styles.actions}>
          <DriverBidForm
            initialPrice={order.offeredPrice}
            disabled={actionsDisabled ?? false}
            onSend={onAccept}
          />
          <button
            type="button"
            className={styles.hideAction}
            disabled={actionsDisabled}
            onClick={onHide}
          >
            Отклонить
          </button>
        </div>
      )}
      {!readOnly && order.status === 'open' && order.offerId != null && (
        <div className={styles.actions}>
          <div className={styles.offerDetails}>
            {order.distanceKm != null && (
              <span>{formatDistance(order.distanceKm)} до зоны подачи</span>
            )}
            {remainingSeconds !== undefined && (
              <span className={remainingSeconds < 10 ? styles.urgentTimer : undefined}>
                Осталось {Math.ceil(remainingSeconds)} с
              </span>
            )}
          </div>
          <DriverBidForm
            initialPrice={order.offeredPrice}
            disabled={actionsDisabled}
            onSend={onAccept}
          />
          <button
            type="button"
            className={styles.hideAction}
            disabled={actionsDisabled}
            onClick={onHide}
          >
            Скрыть
          </button>
        </div>
      )}
    </li>
  );
}
