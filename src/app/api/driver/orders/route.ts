import {driverReplayStream} from '@/features/driver/api/driver-replay-stream';
import {readDriverBackend} from '@/features/driver/api/driver-backend';
import {isDriverBid, isDriverOrders} from '@/features/driver/api/driver-orders';

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function driverToken(request: Request) {
  return /^Bearer ([A-Za-z0-9_-]{24,})$/i.exec(
    request.headers.get('Authorization') ?? '',
  )?.[1];
}

/** Streams replay snapshots for the authenticated device. */
export function GET(request: Request): Response {
  const token = driverToken(request);
  const headers = {'Cache-Control': 'no-store'};
  if (!token) return Response.json({error: 'unauthorized'}, {status: 401, headers});
  try {
    return new Response(driverReplayStream(token, request.signal), {
      headers: {
        ...headers,
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch {
    return Response.json({error: 'unavailable'}, {status: 502, headers});
  }
}

/** Reads the live order feed and estimates via the assistant WebSocket. */
export async function POST(request: Request): Promise<Response> {
  const headers = {'Cache-Control': 'no-store'};
  const token = driverToken(request);
  if (!token) {
    return Response.json({error: 'unauthorized'}, {status: 401, headers});
  }

  const body: unknown = await request.json().catch(() => undefined);
  if (typeof body !== 'object' || body === null) {
    return Response.json({error: 'invalid_request'}, {status: 400, headers});
  }

  if ('offers' in body && 'action' in body && body.action === 'hide') {
    const offers: unknown = body.offers;
    if (!Array.isArray(offers) || !offers.length || offers.length > 1000) {
      return Response.json({error: 'invalid_request'}, {status: 400, headers});
    }
    return sendOfferCommand(token, 'buddee_hide_many', {offers}, headers);
  }

  if ('orderId' in body) {
    const action = 'action' in body ? body.action : 'accept';
    if (action !== 'accept' && action !== 'hide') {
      return Response.json({error: 'invalid_request'}, {status: 400, headers});
    }
    const price = 'price' in body ? body.price : undefined;
    if ((price !== undefined && !isDriverBid(price)) ||
        (action === 'hide' && price !== undefined)) {
      return Response.json({error: 'invalid_price'}, {status: 400, headers});
    }
    const offerId = 'offerId' in body ? body.offerId : undefined;
    if (offerId !== undefined && (typeof offerId !== 'string' || !uuidPattern.test(offerId))) {
      return Response.json({error: 'invalid_request'}, {status: 400, headers});
    }
    return updateOffer(token, body.orderId, action, price, offerId, headers);
  }

  if (
    !('driverZone' in body) ||
    typeof body.driverZone !== 'number' ||
    !Number.isSafeInteger(body.driverZone) ||
    body.driverZone < 1
  ) {
    return Response.json({error: 'invalid_request'}, {status: 400, headers});
  }
  const result = await readDriverBackend(token, (message) => {
    if (message.type !== 'buddee_orders') return undefined;
    const payload = message.payload;
    if (typeof payload === 'object' && payload !== null) {
      if ('status' in payload && payload.status === 'unauthorized') {
        return {error: 'unauthorized'} as const;
      }
      if ('orders' in payload && isDriverOrders(payload.orders)) {
        return {orders: payload.orders, ...('replay' in payload && payload.replay === true ? {replay: true} : {})};
      }
    }
    throw new Error('Invalid assistant order feed');
  }, {type: 'buddee_orders', payload: {driver_zone: body.driverZone}});

  if ('error' in result) {
    const status = result.error === 'unauthorized' ? 401 : 502;
    return Response.json(result, {status, headers});
  }
  return Response.json(result, {headers});
}

async function updateOffer(
  token: string,
  orderId: unknown,
  action: 'accept' | 'hide',
  price: number | undefined,
  offerId: string | undefined,
  headers: HeadersInit,
) {
  if (typeof orderId !== 'string' || !uuidPattern.test(orderId)) {
    return Response.json({error: 'invalid_request'}, {status: 400, headers});
  }
  const type = action === 'hide' ? 'buddee_hide' : 'buddee_accept';
  return sendOfferCommand(token, type, {order_id: orderId, offer_id: offerId, price}, headers);
}

async function sendOfferCommand(
  token: string,
  type: 'buddee_hide' | 'buddee_accept' | 'buddee_hide_many',
  command: object,
  headers: HeadersInit,
) {
  const result = await readDriverBackend(token, (message) => {
    if (message.type !== type) return undefined;
    const payload = message.payload;
    if (typeof payload !== 'object' || payload === null ||
        !('status' in payload) || typeof payload.status !== 'string') {
      throw new Error('Invalid driver offer response');
    }
    return {status: payload.status};
  }, {type, payload: command});
  if ('error' in result) {
    return Response.json(result, {
      status: result.error === 'unauthorized' ? 401 : 502, headers,
    });
  }
  if (result.status === 'ok') return Response.json(result, {headers});
  return Response.json({error: result.status}, {
    status: result.status === 'unauthorized' ? 401 : 409, headers,
  });
}
