import {replayAccountId} from '@/features/driver/api/replay-driver-id';
import {failureStatus, requestForDriver} from '@/features/driver/api/service-socket';
import {shiftReplayStream} from '@/features/driver/api/shift-replay-stream';

/** Proxies the anonymous shift catalog or stream through Buddee Backend. */
export async function GET(request: Request) {
  const origin = process.env.BUDDEE_BACKEND_URL ?? 'http://127.0.0.1:8080';
  const url = new URL('/api/replay', origin);
  const query = new URL(request.url).searchParams;
  url.search = query.toString();
  try {
    if (query.has('shiftId')) {
      return new Response(shiftReplayStream(query, request.signal), {
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Accel-Buffering': 'no',
        },
      });
    }
    const upstream = await fetch(url, {
      cache: 'no-store', signal: request.signal, redirect: 'error',
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch {
    return new Response(null, {status: 502});
  }
}

type ShiftReply = {status: string};

function isShiftReply(message: Record<string, unknown>, type: string): ShiftReply | undefined {
  const payload = message.payload;
  if (message.type !== type) return undefined;
  if (typeof payload !== 'object' || payload === null ||
      !('status' in payload) || typeof payload.status !== 'string') {
    throw new Error('Invalid shift reply');
  }
  return {status: payload.status};
}

async function shiftRequest(
  type: 'replay_shift_start' | 'replay_shift_end',
  driverId: string,
  payload: object,
) {
  const headers = {'Cache-Control': 'no-store'};
  const result = await requestForDriver(
    driverId, type, payload, (message) => isShiftReply(message, type), 20000,
  );
  if ('error' in result) {
    return Response.json({error: result.code ?? result.error},
      {status: failureStatus(result), headers});
  }
  if (result.status === 'ok') return Response.json(result, {status: 202, headers});
  return Response.json({error: result.status}, {
    status: result.status === 'unavailable' ? 502 : 409, headers,
  });
}

/** Starts (or restarts) the selected shift for the driver; the backend checks the driver. */
export async function POST(request: Request) {
  const contentType = request.headers.get('content-type');
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
      contentType?.split(';')[0] !== 'application/json') {
    return new Response(null, {status: 403});
  }
  const body: unknown = await request.json().catch(() => undefined);
  const driverId = typeof body === 'object' && body !== null && 'driverId' in body
    ? replayAccountId(body.driverId) : undefined;
  if (!driverId || typeof body !== 'object' || body === null ||
      !('selectionId' in body) || typeof body.selectionId !== 'string') {
    return new Response(null, {status: 400});
  }
  return shiftRequest('replay_shift_start', driverId, {selection_id: body.selectionId});
}

/** Closes the shift of the driver; the simulator stops. */
export async function DELETE(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return new Response(null, {status: 403});
  }
  const body: unknown = await request.json().catch(() => undefined);
  const driverId = typeof body === 'object' && body !== null && 'driverId' in body
    ? replayAccountId(body.driverId) : undefined;
  if (!driverId) return new Response(null, {status: 400});
  return shiftRequest('replay_shift_end', driverId, {});
}
