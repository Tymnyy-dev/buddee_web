import {randomUUID} from 'node:crypto';

import WebSocket from 'ws';

import type {ShiftCommand} from './driver-shift';

/** Failure reported by the authenticated backend connection. */
export type DriverFailure = {
  error: 'unauthorized' | 'rejected' | 'unavailable';
  code?: 'driver_busy';
};

type DriverRequest =
  | {type: ShiftCommand}
  | {type: 'buddee_orders' | 'buddee_accept' | 'buddee_hide' | 'buddee_hide_many' | 'driver_utterance'; payload: object};

/** Resolves the server-side URL for a driver WebSocket. */
export function driverSocketUrl(path: '/ws' | '/ws/shift') {
  const url = new URL(path, process.env.BUDDEE_BACKEND_URL ?? 'http://127.0.0.1:8080');
  if (url.protocol === 'http:') url.protocol = 'ws:';
  if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    throw new Error('Invalid driver WebSocket URL');
  }
  return url;
}

/** Reads a result from an authenticated connection and closes the socket. */
export async function readDriverBackend<T>(
  token: string,
  read: (message: Record<string, unknown>) => T | undefined,
  request: DriverRequest,
): Promise<T | DriverFailure> {
  const requestId = randomUUID();
  const assistant = 'payload' in request;

  try {
    const url = driverSocketUrl(assistant ? '/ws/shift' : '/ws');

    return await new Promise<T | DriverFailure>((resolve) => {
      const socket = new WebSocket(url, {
        headers: {Authorization: 'Bearer ' + token},
        maxPayload: 2 * 1024 * 1024,
      });
      let settled = false;
      let authenticated = false;
      const timeout = setTimeout(
        () => finish({error: 'unavailable'}),
        assistant ? 30000 : 5000,
      );

      function finish(result: T | DriverFailure) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve(result);
        socket.terminate();
      }

      if ('payload' in request) {
        socket.on('open', () => {
          socket.send(JSON.stringify({
            type: request.type,
            event_id: requestId,
            ts: new Date().toISOString().slice(0, 19).replace('T', ' '),
            payload: request.payload,
          }));
        });
      }
      socket.on('error', () => finish({error: 'unavailable'}));
      socket.on('close', () => finish({error: 'unavailable'}));
      socket.on('unexpected-response', (request, response) => {
        response.resume();
        finish({
          error: response.statusCode === 401 ||
              (assistant && response.statusCode === 403)
            ? 'unauthorized'
            : 'unavailable',
        });
        request.destroy();
      });
      socket.on('message', (payload, isBinary) => {
        if (settled || isBinary) return;
        try {
          const message: unknown = JSON.parse(payload.toString());
          if (!isRecord(message)) return;

          if (!assistant && !authenticated) {
            if (message.type !== 'session.ready') return;
            if (!isRecord(message.actor) || message.actor.role !== 'driver') {
              finish({error: 'unauthorized'});
              return;
            }
            authenticated = true;
            socket.send(JSON.stringify({type: request.type, requestId}));
            return;
          }

          const replyId = assistant
            ? message.reply_to_event_id
            : message.requestId;
          if (replyId !== requestId) return;
          if (message.type === 'error') {
            const code = isRecord(message.payload)
              ? message.payload.code ?? message.code
              : message.code;
            finish({
              error: code === 'internal_error' ? 'unavailable' : 'rejected',
              code: code === 'driver_busy' ? 'driver_busy' : undefined,
            });
            return;
          }

          const result = read(message);
          if (result !== undefined) finish(result);
        } catch {
          finish({error: 'unavailable'});
        }
      });
    });
  } catch {
    return {error: 'unavailable'};
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
