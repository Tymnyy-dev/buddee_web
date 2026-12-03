import {replayAccountId} from '@/features/driver/api/replay-driver-id';
import {failureStatus, requestAudioForDriver} from '@/features/driver/api/service-socket';
import {isTimeZone} from '@/features/driver/api/time-zone';

/** Largest recording the backend accepts (15 s of Opus). */
const maxBodyBytes = 96 * 1024;
const maxFrameBytes = 16 * 1024;

/** Splits the body into backend frames, each preceded by its `u16` length. */
function readFrames(body: Uint8Array) {
  const frames: Uint8Array[] = [];
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  for (let offset = 0; offset < body.length;) {
    if (offset + 2 > body.length) return undefined;
    const length = view.getUint16(offset);
    offset += 2;
    if (length < 3 || length > maxFrameBytes || offset + length > body.length) return undefined;
    const frame = body.subarray(offset, offset + length);
    // The backend requires sequence numbers 0, 1, 2… without gaps.
    if (((frame[0] << 8) | frame[1]) !== frames.length) return undefined;
    frames.push(frame);
    offset += length;
  }
  return frames.length ? frames : undefined;
}

/** Sends an Opus recording of the driver's request to the backend assistant. */
export async function POST(request: Request): Promise<Response> {
  const headers = {'Cache-Control': 'no-store'};
  const url = new URL(request.url);
  const driverId = replayAccountId(url.searchParams.get('driverId'));
  const timeZone = url.searchParams.get('timeZone') ?? undefined;
  const declared = Number(request.headers.get('content-length'));
  if (!driverId || (timeZone !== undefined && !isTimeZone(timeZone)) ||
      !declared || declared > maxBodyBytes) {
    return Response.json({error: 'invalid_request'}, {status: 400, headers});
  }
  const body = new Uint8Array(await request.arrayBuffer().catch(() => new ArrayBuffer(0)));
  const frames = body.length <= maxBodyBytes ? readFrames(body) : undefined;
  if (!frames) return Response.json({error: 'invalid_request'}, {status: 400, headers});

  const started = performance.now();
  const result = await requestAudioForDriver(driverId, frames, timeZone);
  if ('error' in result) {
    return Response.json(result, {status: failureStatus(result), headers});
  }
  const timing = `backend;dur=${Math.round(performance.now() - started)}`;
  return Response.json(result, {headers: {...headers, 'Server-Timing': timing}});
}
