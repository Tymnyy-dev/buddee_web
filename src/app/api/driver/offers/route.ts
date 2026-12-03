import {replayAccountId} from '@/features/driver/api/replay-driver-id';
import {failureStatus, requestForDriver} from '@/features/driver/api/service-socket';
import {isDriverBid} from '@/features/driver/api/driver-orders';

/** Accepts or declines an order of the simulated feed on behalf of the selected driver. */
export async function POST(request: Request): Promise<Response> {
  const headers = {'Cache-Control': 'no-store'};
  const body: unknown = await request.json().catch(() => undefined);
  if (typeof body !== 'object' || body === null) {
    return Response.json({error: 'invalid_request'}, {status: 400, headers});
  }
  const driverId = 'driverId' in body ? replayAccountId(body.driverId) : undefined;
  const action = 'action' in body ? body.action : undefined;
  const price = 'price' in body ? body.price : undefined;
  const feedNumber = 'feedNumber' in body ? body.feedNumber : undefined;
  const byNumber = typeof feedNumber === 'number' &&
    Number.isSafeInteger(feedNumber) && feedNumber >= 1;
  const orderId = 'orderId' in body ? body.orderId : undefined;
  if (!driverId ||
      !(byNumber || (typeof orderId === 'string' && orderId && orderId.length <= 64)) ||
      (action !== 'accept' && action !== 'decline') ||
      (price !== undefined && (action === 'decline' || !isDriverBid(price)))) {
    return Response.json({error: 'invalid_request'}, {status: 400, headers});
  }

  const type = action === 'accept' ? 'buddee_accept' : 'buddee_hide';
  const result = await requestForDriver(driverId, type, {
    ...(byNumber ? {feed_number: feedNumber} : {order_id: orderId}),
    ...(price === undefined ? {} : {price}),
  }, (message) => {
    if (message.type !== type) return undefined;
    const payload = message.payload;
    if (typeof payload !== 'object' || payload === null ||
        !('status' in payload) || typeof payload.status !== 'string') {
      throw new Error('Invalid offer reply');
    }
    return {status: payload.status};
  }, 10000);
  if ('error' in result) {
    return Response.json({error: result.code ?? result.error},
      {status: failureStatus(result), headers});
  }
  if (result.status === 'ok') return Response.json(result, {headers});
  return Response.json({error: result.status}, {status: 409, headers});
}
