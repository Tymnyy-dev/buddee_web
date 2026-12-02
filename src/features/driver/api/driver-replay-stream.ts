import {randomUUID} from 'node:crypto';

import WebSocket from 'ws';

import {driverSocketUrl} from './driver-backend';
import {parseReplayState} from './driver-replay';

/** Bridges the authenticated replay subscription into a newline-delimited stream. */
export function driverReplayStream(token: string, signal: AbortSignal) {
  const url = driverSocketUrl('/ws/shift');
  let close: (() => void) | undefined;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const socket = new WebSocket(url, {
        headers: {Authorization: 'Bearer ' + token},
        handshakeTimeout: 5000,
        maxPayload: 1024 * 1024,
      });
      const encoder = new TextEncoder();
      const handshake = setTimeout(() => finish(), 5000);
      const heartbeat = setInterval(() => enqueue('\n'), 15000);

      function finish(cancelled = false) {
        if (!close) return;
        close = undefined;
        clearTimeout(handshake);
        clearInterval(heartbeat);
        signal.removeEventListener('abort', finishOnAbort);
        socket.terminate();
        if (!cancelled) controller.close();
      }

      function finishOnAbort() {
        finish();
      }

      function enqueue(line: string) {
        if (!close) return;
        if ((controller.desiredSize ?? 0) <= 0) {
          finish();
          return;
        }
        controller.enqueue(encoder.encode(line));
      }

      close = () => finish(true);
      signal.addEventListener('abort', finishOnAbort, {once: true});
      socket.on('close', () => finish());
      socket.on('error', () => finish());
      socket.on('open', () => {
        socket.send(JSON.stringify({
          type: 'replay_subscribe',
          event_id: randomUUID(),
          ts: new Date().toISOString().slice(0, 19).replace('T', ' '),
          payload: {},
        }));
      });
      socket.on('message', (raw, binary) => {
        if (!close || binary) return;
        try {
          const frame = JSON.parse(raw.toString());
          if (frame?.type !== 'replay_state') {
            if (frame?.type === 'error') finish();
            return;
          }
          const snapshot = parseReplayState(frame.payload?.snapshot);
          clearTimeout(handshake);
          enqueue(JSON.stringify(snapshot) + '\n');
        } catch {
          finish();
        }
      });
      if (signal.aborted) finish();
    },
    cancel() {
      close?.();
    },
  }, {highWaterMark: 1024 * 1024, size: chunk => chunk.byteLength});
}
