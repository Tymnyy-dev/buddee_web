import WebSocket from 'ws';

import {driverSocketUrl} from './driver-backend';

/** Relays the replay-only WebSocket to the browser as newline-delimited JSON. */
export function shiftReplayStream(query: URLSearchParams, signal: AbortSignal) {
  const url = driverSocketUrl('/ws/shift');
  const command = {
    type: 'replay_run',
    driverId: query.get('driverId'),
    shiftId: query.get('shiftId'),
    dataset: query.get('dataset') ?? undefined,
    speed: query.has('speed') ? Number(query.get('speed')) : undefined,
  };
  let cancel: (() => void) | undefined;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const socket = new WebSocket(url, 'buddee.replay.v1', {
        handshakeTimeout: 5000,
        maxPayload: 10 * 1024 * 1024,
      });
      const encoder = new TextEncoder();
      const heartbeat = setInterval(() => enqueue('\n'), 15000);

      function finish(cancelled = false) {
        if (!cancel) return;
        cancel = undefined;
        clearInterval(heartbeat);
        signal.removeEventListener('abort', abort);
        socket.terminate();
        if (!cancelled) controller.close();
      }

      function abort() {
        finish();
      }

      function enqueue(line: string) {
        if (!cancel) return;
        if ((controller.desiredSize ?? 0) <= 0) {
          finish();
          return;
        }
        controller.enqueue(encoder.encode(line));
      }

      cancel = () => finish(true);
      signal.addEventListener('abort', abort, {once: true});
      socket.once('open', () => {
        socket.send(JSON.stringify(command), error => {
          if (error) finish();
        });
      });
      socket.on('message', (raw, binary) => {
        if (binary) {
          finish();
          return;
        }
        enqueue(raw.toString() + '\n');
      });
      socket.once('close', () => finish());
      socket.on('error', () => finish());
      if (signal.aborted) finish();
    },
    cancel() {
      cancel?.();
    },
  }, {highWaterMark: 1024 * 1024, size: chunk => chunk.byteLength});
}
