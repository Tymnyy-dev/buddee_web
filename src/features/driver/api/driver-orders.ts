const statusLabels = {
  open: 'Открыт',
  assigned: 'Назначен вам',
  cancelled: 'Отменён',
  completed: 'Завершён',
} as const;

/** Highest integer price accepted by the Buddee order protocol. */
export const maximumDriverBid = 2147483647;

/** Checks a final price in whole rubles. */
export function isDriverBid(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) &&
    value > 0 && value <= maximumDriverBid;
}

/** Historical factors contributing to the score for the passenger price. */
export interface OrderProfitability {
  score: number;
  partial: boolean;
  price: number;
  hourlyRevenue: number | null;
  destinationDemand: number | null;
}

/** Order fields shown in the driver's feed. */
export interface DriverOrder {
  id: string;
  pickup: string;
  destination: string;
  offeredPrice: number;
  finalPrice: number | null;
  recommended?: boolean;
  pricingPending?: boolean;
  profitability?: OrderProfitability | null;
  respondedPrice?: number | null;
  assignedToDriver?: boolean;
  bidResult?: 'received' | 'not_received' | null;
  status: keyof typeof statusLabels;
  recommendedBidRub?: number | null;
  distanceKm?: number | null;
  tripDistanceKm?: number | null;
  tripDistanceEstimated?: boolean;
  offerId?: string | null;
  feedNumber?: number | null;
  createdAt?: string;
  replayed?: boolean;
  marketMedianRub?: number | null;
  bidRangeRub?: {p25: number; p75: number} | null;
}

/** Returns the Russian label for an order status. */
export function orderStatusLabel(status: DriverOrder['status']): string {
  return statusLabels[status];
}

/** Checks the order fields consumed by the feed. */
export function isDriverOrders(value: unknown): value is DriverOrder[] {
  return Array.isArray(value) && value.every(isDriverOrder);
}

function isDriverOrder(value: unknown): value is DriverOrder {
  if (typeof value !== 'object' || value === null) return false;
  const order = value as Record<string, unknown>;
  return (
    typeof order.id === 'string' &&
    typeof order.pickup === 'string' &&
    typeof order.destination === 'string' &&
    typeof order.offeredPrice === 'number' &&
    Number.isSafeInteger(order.offeredPrice) &&
    (order.finalPrice === null ||
      (typeof order.finalPrice === 'number' &&
        Number.isSafeInteger(order.finalPrice))) &&
    typeof order.status === 'string' &&
    Object.hasOwn(statusLabels, order.status) &&
    isOptionalPrice(order.respondedPrice, true) &&
    (order.assignedToDriver === undefined ||
      typeof order.assignedToDriver === 'boolean') &&
    (order.bidResult == null || order.bidResult === 'received' ||
      order.bidResult === 'not_received') &&
    isOptionalPrice(order.recommendedBidRub, true) &&
    isOptionalPrice(order.marketMedianRub, false) &&
    isOptionalBidRange(order.bidRangeRub) &&
    (order.recommended === undefined || typeof order.recommended === 'boolean') &&
    (order.pricingPending === undefined || typeof order.pricingPending === 'boolean') &&
    isOptionalProfitability(order.profitability) &&
    (order.createdAt === undefined ||
      (typeof order.createdAt === 'string' &&
        Number.isFinite(Date.parse(order.createdAt)))) &&
    (order.replayed === undefined || typeof order.replayed === 'boolean') &&
    isOptionalDistance(order.distanceKm) &&
    isOptionalDistance(order.tripDistanceKm) &&
    (order.tripDistanceEstimated === undefined ||
      typeof order.tripDistanceEstimated === 'boolean') &&
    (order.offerId == null || typeof order.offerId === 'string') &&
    (order.feedNumber == null || Number.isSafeInteger(order.feedNumber))
  );
}

function isOptionalPrice(value: unknown, integer: boolean): boolean {
  return value == null || (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    (!integer || (Number.isInteger(value) && value <= 2147483647))
  );
}

function isOptionalBidRange(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value !== 'object' || !('p25' in value) || !('p75' in value)) {
    return false;
  }
  return (
    typeof value.p25 === 'number' &&
    typeof value.p75 === 'number' &&
    isOptionalPrice(value.p25, true) &&
    isOptionalPrice(value.p75, true) &&
    value.p25 <= value.p75
  );
}


function isOptionalDistance(value: unknown): boolean {
  return value == null ||
    (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

function isScore(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) &&
    value >= 0 && value <= 100;
}

function isOptionalProfitability(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value !== 'object') return false;
  const score = value as Record<string, unknown>;
  return isScore(score.score) && typeof score.partial === 'boolean' &&
    isScore(score.price) &&
    (score.hourlyRevenue === null || isScore(score.hourlyRevenue)) &&
    (score.destinationDemand === null || isScore(score.destinationDemand));
}
