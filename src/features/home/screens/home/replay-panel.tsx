'use client';

import {useEffect, useRef, useState} from 'react';

import {
  parseReplayState, parseShiftReplayEvent, type ReplaySnapshot, type ShiftReplayEvent,
} from '@/features/driver/api/driver-replay';

import {DriverOrderCard} from './driver-order-card';
import type {DriverOrdersHandle} from './driver-orders-feed';
import {EndShiftButton} from './end-shift-form';
import {ReplayVoice} from './replay-voice';
import {StartShiftForm} from './start-shift-form';
import styles from './home-screen.module.css';

const timelinePageSize = 50;
type TimelineRow = Pick<ShiftReplayEvent, 'type' | 'source_ts' | 'row_id' | 'label'> & {
  details: string;
};
const reactionLabels = new Map([
  ['accept', 'Принято'], ['decline', 'Отклонено'],
  ['forward', 'Без ответа'], ['acceptFailed', 'Заказ уже недоступен'],
]);
const rubles = new Intl.NumberFormat('ru-RU', {style: 'currency', currency: 'RUB',
  maximumFractionDigits: 0});

function eventDetails({type, data}: ShiftReplayEvent) {
  const details: string[] = [];
  if (typeof data.order_id === 'string') details.push(`Заказ ${data.order_id}`);
  const price = type === 'bid' ? data.bid_price : data.price;
  if (typeof price === 'number') details.push(rubles.format(price));
  if (typeof data.pickup_m === 'number') details.push(`${data.pickup_m} м до подачи`);
  if (typeof data.status === 'string') details.push(reactionLabels.get(data.status) ?? data.status);
  if (type === 'feed_snapshot' && Array.isArray(data.orders)) {
    details.push(`Заказов ${data.orders.length}`);
  }
  return details.join(' · ');
}

interface ReplayDecision {
  decision: 'accept' | 'decline';
  price?: number;
}

function parseDecisions(value: unknown) {
  const result: Record<string, ReplayDecision> = {};
  if (typeof value !== 'object' || value === null) return result;
  for (const [orderId, entry] of Object.entries(value)) {
    if (typeof entry !== 'object' || entry === null || !('decision' in entry)) continue;
    if (entry.decision !== 'accept' && entry.decision !== 'decline') continue;
    result[orderId] = {
      decision: entry.decision,
      ...('price' in entry && typeof entry.price === 'number' ? {price: entry.price} : {}),
    };
  }
  return result;
}

const offersEndpoint = `${process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? ''}/api/driver/offers`;

const statuses = {
  waiting: 'Ожидаем запуск смены.',
  running: 'Воспроизведение идёт.',
  paused: 'Воспроизведение приостановлено.',
  done: 'Прогон завершён.',
  stopped: 'Воспроизведение остановлено.',
  interrupted: 'Связь с симулятором прервана.',
} as const;

function formatTime(value: string) {
  return value.replace(/^(\d{4})-(\d{2})-(\d{2})[T ]/, '$3.$2.$1 ');
}

function socketUrl() {
  const url = new URL('/ws/shift', window.location.href);
  url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '3000') {
    url.port = '8080';
  }
  return url;
}

/** Shows the shared shift announced by the simulator. */
export function ReplayPanel() {
  const [snapshot, setSnapshot] = useState<ReplaySnapshot | null>(null);
  const [timeline, setTimeline] = useState<TimelineRow[]>([]);
  const [timelineLimit, setTimelineLimit] = useState(timelinePageSize);
  const [status, setStatus] = useState('Подключаемся к бэкенду…');
  const [connected, setConnected] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, ReplayDecision>>({});
  const [decisionError, setDecisionError] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [shiftActive, setShiftActive] = useState(false);
  const [prepared, setPrepared] = useState<{
    id: string; driverId: string; start: string;
  }>();
  const [shift, setShift] = useState<{driverId: string; shiftId: string}>();
  const cursor = useRef<{runId: string | null; sequence: number}>({runId: null, sequence: 0});

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket;
    let retry: ReturnType<typeof setTimeout>;

    function connect() {
      socket = new WebSocket(socketUrl(), 'buddee.replay.watch.v1');
      socket.addEventListener('open', () => {
        socket.send(JSON.stringify({
          type: 'watch_replay', runId: cursor.current.runId, after: cursor.current.sequence,
        }));
      });
      socket.addEventListener('message', message => {
        if (stopped) return;
        try {
          if (typeof message.data !== 'string') throw new Error('Invalid replay frame');
          const frame: unknown = JSON.parse(message.data);
          if (!frame || typeof frame !== 'object' || !('type' in frame) ||
              !('runId' in frame)) throw new Error('Invalid replay frame');
          if (frame.type === 'broadcast_state') {
            if ((frame.runId !== null && typeof frame.runId !== 'string') ||
                !('status' in frame) || typeof frame.status !== 'string' ||
                !Object.hasOwn(statuses, frame.status)) throw new Error('Invalid replay state');
            if (cursor.current.runId !== frame.runId) {
              cursor.current = {runId: frame.runId, sequence: 0};
              setSnapshot(null);
              setTimeline([]);
              setTimelineLimit(timelinePageSize);
            }
            setShift('driverId' in frame && typeof frame.driverId === 'string' &&
              'shiftId' in frame && typeof frame.shiftId === 'string'
              ? {driverId: frame.driverId, shiftId: frame.shiftId} : undefined);
            const selection = 'prepared' in frame ? frame.prepared : undefined;
            setPrepared(selection && typeof selection === 'object' &&
              'id' in selection && typeof selection.id === 'string' &&
              'driverId' in selection && typeof selection.driverId === 'string' &&
              'start' in selection && typeof selection.start === 'string'
              ? {id: selection.id, driverId: selection.driverId, start: selection.start}
              : undefined);
            setStatus(statuses[frame.status as keyof typeof statuses]);
            const active = frame.status === 'running' || frame.status === 'paused';
            setConnected(true);
            setShiftActive(active);
            setDecisions(parseDecisions('decisions' in frame ? frame.decisions : undefined));
            return;
          }
          if (frame.type !== 'replay_event' || frame.runId !== cursor.current.runId ||
              !('sequence' in frame) || frame.sequence !== cursor.current.sequence + 1 ||
              !('event' in frame)) throw new Error('Invalid replay event sequence');
          const historicalEvent = parseShiftReplayEvent(frame.event);
          if (historicalEvent.type === 'feed_snapshot') {
            const snapshot = parseReplayState({
              ...historicalEvent.data,
              replay_ts: historicalEvent.source_ts.slice(0, 19).replace('T', ' '),
            });
            if (!snapshot) throw new Error('Missing replay snapshot');
            setSnapshot(snapshot);
          }
          const {type, source_ts, row_id, label} = historicalEvent;
          const row = {type, source_ts, row_id, label, details: eventDetails(historicalEvent)};
          cursor.current.sequence = frame.sequence;
          setTimeline(previous => [...previous, row]);
        } catch {
          socket.close();
        }
      });
      socket.addEventListener('close', () => {
        if (stopped) return;
        setConnected(false);
        setShiftActive(false);
        setStatus('Связь с бэкендом прервана. Переподключаемся…');
        retry = setTimeout(connect, 1500);
      });
    }

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket.close();
    };
  }, []);

  // After a run ends, `shift` still describes it; a newly selected shift
  // belongs to the prepared driver, who may differ.
  const driverId = (shiftActive ? shift?.driverId : undefined) ??
    prepared?.driverId ?? shift?.driverId;

  const busy = useRef(false);

  /** Answers an order of the simulated feed by its id or its "Заказ №N" number. */
  async function decide(
    target: {orderId: string} | {feedNumber: number},
    action: 'accept' | 'decline',
    price?: number,
  ) {
    if (!driverId || busy.current) return 'Предложение уже недоступно или выполняется другой отклик.';
    busy.current = true;
    setDeciding(true);
    setDecisionError('');
    try {
      const response = await fetch(offersEndpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({driverId, ...target, action, price}),
      });
      if (response.status === 409) throw new Error('Offer unavailable');
      if (!response.ok) throw new Error('Decision failed');
      return action === 'accept' ? 'Отклик отправлен.' : 'Заказ скрыт.';
    } catch {
      setDecisionError('Не удалось отправить ответ. Заказ мог устареть.');
      return 'Предложение уже недоступно.';
    } finally {
      busy.current = false;
      setDeciding(false);
    }
  }

  /** Lets voice commands see and answer the cards by their feed numbers. */
  const voiceOrders = useRef<DriverOrdersHandle>({
    offers: () => [], refresh: () => undefined,
    update: async () => 'Предложение уже недоступно.',
  });
  useEffect(() => {
    voiceOrders.current = {
      offers: () => !shiftActive || !snapshot ? [] : snapshot.orders.flatMap((order, index) =>
        decisions[order.id] ? [] : [{
          id: order.id, pickup: order.pickup, destination: order.destination,
          offeredPrice: order.offeredPrice, offerId: order.offerId ?? order.id,
          number: order.feedNumber ?? index + 1,
        }]),
      refresh: () => undefined,
      update: (offer, action, price) =>
        decide({feedNumber: offer.number}, action === 'accept' ? 'accept' : 'decline', price),
    };
  });

  const details = snapshot && [
    snapshot.replay_ts && formatTime(snapshot.replay_ts),
    snapshot.driver_zone != null && `Зона ${snapshot.driver_zone}`,
    snapshot.radius_m != null && `Радиус ${snapshot.radius_m} м`,
  ].filter(Boolean).join(' · ');

  return (
    <>
      <div className={styles.controls}>
      <section className={`${styles.shiftPanel} ${styles.replaySettings}`}>
        {shift && (shiftActive || !prepared) && <h2>Водитель {shift.driverId} · смена {shift.shiftId}</h2>}
        <p role="status">{status}</p>
        {prepared ? (
          <p>Выбран водитель {prepared.driverId} · {formatTime(prepared.start)}</p>
        ) : <p>Выберите смену в симуляторе.</p>}
        <StartShiftForm key={prepared?.id} selectionId={prepared?.id} driverId={driverId}
          disabled={!connected} running={shiftActive} />
        {shiftActive && <EndShiftButton driverId={driverId} />}
      </section>
      <ReplayVoice orders={voiceOrders} driverId={driverId} replayTs={snapshot?.replay_ts} active={shiftActive} selectionId={prepared?.id} status={status} />
      </div>
      {snapshot && (
        <section className={styles.ordersFeed}>
          <h2>Лента симуляции</h2>
          {details && <p className={styles.feedMessage}>{details}</p>}
          {decisionError && <p role="alert">{decisionError}</p>}
          {snapshot.orders.length === 0 ? <p className={styles.feedMessage}>Лента пуста.</p> : (
            <ul className={styles.ordersList}>
              {snapshot.orders.flatMap((order, index) => {
                const answer = decisions[order.id];
                if (answer?.decision === 'decline') return [];
                const card = answer ? {...order, respondedPrice: answer.price ?? order.offeredPrice} : order;
                return [(
                  <DriverOrderCard key={`${order.id}:${index}`} order={card}
                    offerNumber={order.feedNumber ?? index + 1} readOnly
                    actionsDisabled={deciding}
                    onAccept={shiftActive && !answer
                      ? price => void decide({orderId: order.id}, 'accept', price) : undefined}
                    onHide={shiftActive && !answer
                      ? () => void decide({orderId: order.id}, 'decline') : undefined} />
                )];
              })}
            </ul>
          )}
        </section>
      )}
      {timeline.length > 0 && (
        <section className={styles.ordersFeed} aria-labelledby="replay-timeline">
          <h2 id="replay-timeline">Хронология смены</h2>
          {timeline.length > timelineLimit && (
            <button type="button" className={styles.replayOlder}
              onClick={() => setTimelineLimit(limit => limit + timelinePageSize)}>
              Показать более ранние события
            </button>
          )}
          <ol className={styles.replayTimeline}>
            {timeline.slice(-timelineLimit).map(item => (
              <li key={`${item.type}:${item.row_id}`}>
                <time dateTime={item.source_ts} title={item.source_ts}>
                  {formatTime(item.source_ts.slice(0, 19))}
                </time>
                <strong>{item.label}</strong>
                {item.details && <span>{item.details}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
