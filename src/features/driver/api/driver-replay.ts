import {isDriverOrders, type DriverOrder} from './driver-orders';

/** Complete read-only feed at one point in the replay. */
export interface ReplaySnapshot {
  orders: DriverOrder[];
  replay_ts?: string;
  driver_zone?: string | null;
  radius_m?: number | null;
}

/** Checks the replay state at the WebSocket and browser boundaries. */
export function parseReplayState(value: unknown): ReplaySnapshot | null {
  if (value === null) return null;
  if (typeof value !== 'object' ||
      !('orders' in value) || !isDriverOrders(value.orders) ||
      ('replay_ts' in value && (typeof value.replay_ts !== 'string' ||
        !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value.replay_ts))) ||
      ('driver_zone' in value && value.driver_zone !== null &&
        typeof value.driver_zone !== 'string') ||
      ('radius_m' in value && value.radius_m !== null &&
        (typeof value.radius_m !== 'number' || !Number.isFinite(value.radius_m)))) {
    throw new Error('Invalid replay snapshot');
  }
  return value as ReplaySnapshot;
}

const eventLabels = {
  shift_start: 'Начало смены',
  feed_snapshot: 'Снимок ленты',
  notification: 'Смарт-уведомление',
  notification_reaction: 'Реакция на уведомление',
  bid: 'Ставка',
  driver_selected: 'Пассажир выбрал водителя',
  trip_completed: 'Поездка завершена',
  trip_cancelled: 'Поездка отменена',
  shift_end: 'Конец смены',
} as const;

export interface ShiftReplayEvent {
  type: keyof typeof eventLabels;
  source_ts: string;
  row_id: string;
  data: Record<string, unknown>;
  label: string;
}

/** Parses an event from the replay-only WebSocket. */
export function parseShiftReplayEvent(value: unknown): ShiftReplayEvent {
  if (!value || typeof value !== 'object' ||
      !('type' in value) || typeof value.type !== 'string' ||
      !Object.hasOwn(eventLabels, value.type) ||
      !('source_ts' in value) || typeof value.source_ts !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/.test(value.source_ts) ||
      !('row_id' in value) || typeof value.row_id !== 'string' ||
      !('data' in value) || !value.data || typeof value.data !== 'object' ||
      Array.isArray(value.data)) {
    throw new Error('Invalid replay event');
  }
  const type = value.type as ShiftReplayEvent['type'];
  return {
    type,
    source_ts: value.source_ts,
    row_id: value.row_id,
    data: value.data as Record<string, unknown>,
    label: eventLabels[type],
  };
}
