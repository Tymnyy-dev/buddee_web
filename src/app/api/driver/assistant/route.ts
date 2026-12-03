import {replayAccountId} from '@/features/driver/api/replay-driver-id';
import {failureStatus, requestForDriver} from '@/features/driver/api/service-socket';

function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 100 ||
      !/^[A-Za-z][A-Za-z_0-9+-]*(?:\/[A-Za-z_0-9+-]+)*$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('ru', {timeZone: value});
    return true;
  } catch {
    return false;
  }
}

/** Sends a confirmed transcript to the assistant on behalf of the simulated driver. */
export async function POST(request: Request): Promise<Response> {
  const headers = {'Cache-Control': 'no-store'};
  const body: unknown = await request.json().catch(() => undefined);
  const driverId = typeof body === 'object' && body !== null && 'driverId' in body
    ? replayAccountId(body.driverId) : undefined;
  if (typeof body !== 'object' || body === null || !driverId ||
      !('text' in body) || typeof body.text !== 'string' ||
      !body.text.trim() || body.text.trim().length > 500 ||
      ('timeZone' in body && !isTimeZone(body.timeZone))) {
    return Response.json({error: 'invalid_request'}, {status: 400, headers});
  }

  const started = performance.now();
  const result = await requestForDriver(driverId, 'driver_utterance', {
    text: body.text.trim(),
    ...('timeZone' in body ? {time_zone: body.timeZone} : {}),
  }, ({type, payload}) => {
    if (type === 'assistant_message' && typeof payload === 'object' &&
        payload !== null && 'text' in payload && typeof payload.text === 'string' &&
        'speak' in payload && typeof payload.speak === 'boolean') {
      return {text: payload.text, speak: payload.speak};
    }
  });

  if ('error' in result) {
    return Response.json(result, {status: failureStatus(result), headers});
  }
  const timing = `backend;dur=${Math.round(performance.now() - started)}`;
  return Response.json(result, {headers: {...headers, 'Server-Timing': timing}});
}
