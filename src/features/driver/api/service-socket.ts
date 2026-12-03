import {randomUUID} from 'node:crypto';

import WebSocket from 'ws';

import {driverSocketUrl} from './driver-backend';

/** Failure of a request made over the service connection. */
export type ServiceFailure = {
  error: 'unauthorized' | 'rejected' | 'unavailable';
  /** Error code reported by the backend, for example `driver_not_selected`. */
  code?: string;
};

interface Pending {
  driverId: string;
  read: (message: Record<string, unknown>) => unknown;
  resolve: (result: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ServiceState {
  socket?: Promise<WebSocket>;
  pending: Map<string, Pending>;
  /** Tail of the queue of audio recordings, which must not interleave on the socket. */
  audio?: Promise<unknown>;
}

// A module-level singleton would be duplicated by hot reloads and per-route bundles.
const stateKey = Symbol.for('buddee.web.serviceSocket');
const holder = globalThis as {[stateKey]?: ServiceState};
const state: ServiceState = holder[stateKey] ??= {pending: new Map()};

function failAll(failure: ServiceFailure) {
  for (const [id, pending] of state.pending) {
    clearTimeout(pending.timer);
    pending.resolve(failure);
    state.pending.delete(id);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function handleMessage(raw: WebSocket.RawData, isBinary: boolean) {
  if (isBinary) return;
  let message: unknown;
  try {
    message = JSON.parse(raw.toString());
  } catch {
    return;
  }
  if (!isRecord(message) || typeof message.reply_to_event_id !== 'string') return;
  const pending = state.pending.get(message.reply_to_event_id);
  if (!pending || message.driver_id !== pending.driverId) return;

  let result: unknown;
  if (message.type === 'error') {
    const code = isRecord(message.payload) ? message.payload.code : undefined;
    result = {
      error: code === 'internal_error' ? 'unavailable' : 'rejected',
      ...(typeof code === 'string' ? {code} : {}),
    } satisfies ServiceFailure;
  } else {
    try {
      result = pending.read(message);
    } catch {
      result = {error: 'unavailable'} satisfies ServiceFailure;
    }
    if (result === undefined) return;
  }
  clearTimeout(pending.timer);
  state.pending.delete(message.reply_to_event_id);
  pending.resolve(result);
}

function connect(): Promise<WebSocket> {
  const token = process.env.SERVICE_TOKEN;
  if (!token) return Promise.reject({error: 'unavailable'} satisfies ServiceFailure);
  return new Promise<WebSocket>((resolve, reject) => {
    const socket = new WebSocket(driverSocketUrl('/ws/shift'), {
      headers: {Authorization: `Bearer ${token}`},
      maxPayload: 2 * 1024 * 1024,
    });
    const drop = (failure: ServiceFailure) => {
      state.socket = undefined;
      failAll(failure);
      reject(failure);
    };
    socket.once('open', () => resolve(socket));
    socket.on('message', handleMessage);
    socket.on('error', () => drop({error: 'unavailable'}));
    socket.on('close', () => drop({error: 'unavailable'}));
    socket.on('unexpected-response', (request, response) => {
      response.resume();
      drop({error: response.statusCode === 401 || response.statusCode === 403
        ? 'unauthorized' : 'unavailable'});
      request.destroy();
    });
  });
}

/**
 * Sends one command to Buddee Backend for a driver over the shared service
 * connection. The service token stays on the server; `driver_id` names the
 * driver in every message. `read` returns the result from a reply, or
 * `undefined` to keep waiting for the next reply.
 */
export async function requestForDriver<T>(
  driverId: string,
  type: string,
  payload: object,
  read: (message: Record<string, unknown>) => T | undefined,
  timeoutMs = 30000,
  simulationTs?: string,
): Promise<T | ServiceFailure> {
  let socket: WebSocket;
  try {
    state.socket ??= connect();
    socket = await state.socket;
  } catch (failure) {
    state.socket = undefined;
    return isRecord(failure) && failure.error === 'unauthorized'
      ? {error: 'unauthorized'} : {error: 'unavailable'};
  }
  return new Promise<T | ServiceFailure>((resolve) => {
    const eventId = randomUUID();
    const timer = setTimeout(() => {
      state.pending.delete(eventId);
      resolve({error: 'unavailable'});
    }, timeoutMs);
    state.pending.set(eventId, {
      driverId, read, timer, resolve: resolve as (result: unknown) => void,
    });
    socket.send(JSON.stringify({
      type,
      event_id: eventId,
      ts: simulationTs ?? audioTimestamp(),
      driver_id: driverId,
      payload,
    }), (error) => {
      if (!error) return;
      clearTimeout(timer);
      state.pending.delete(eventId);
      resolve({error: 'unavailable'});
    });
  });
}

/** HTTP status for a failed service request. A rejected service token is a server fault. */
export function failureStatus({error, code}: ServiceFailure) {
  if (error === 'rejected') return code === 'driver_not_selected' ? 403 : 409;
  return 502;
}

/** Reply to a voice recording: what the backend heard and what the assistant answered. */
export type AudioReply = {transcript: string; text: string; speak: boolean};

const maxAudioFrames = 64;

/** Matches the `YYYY-MM-DD HH:mm:ss` simulation time the backend sends as `replay_ts`. */
export function isSimulationTs(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value);
}

/** Envelope time: the simulation time when known, otherwise the wall clock. */
function audioTimestamp(simulationTs?: string) {
  return simulationTs ?? new Date().toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Sends one recording to the backend as `audio_start`, binary frames and
 * `audio_end`. Binary frames belong to the driver of the latest `audio_start`
 * on the connection, so recordings are queued and sent one at a time.
 */
export function requestAudioForDriver(
  driverId: string,
  frames: Uint8Array[],
  simulationTs?: string,
): Promise<AudioReply | ServiceFailure> {
  if (!frames.length || frames.length > maxAudioFrames) {
    return Promise.resolve({error: 'rejected', code: 'audio_invalid'});
  }
  const run = async (): Promise<AudioReply | ServiceFailure> => {
    const started = await requestForDriver(driverId, 'audio_start', {
      codec: 'opus', sample_rate: 16000,
    }, ({type}) => type === 'audio_started' ? true : undefined, undefined, simulationTs);
    if (typeof started !== 'boolean') return started;

    let socket: WebSocket;
    try {
      socket = await state.socket!;
    } catch {
      return {error: 'unavailable'};
    }
    const cancel = () => socket.send(JSON.stringify({
      type: 'audio_cancel', event_id: randomUUID(), ts: audioTimestamp(simulationTs),
      driver_id: driverId, payload: {},
    }), () => undefined);
    try {
      for (const frame of frames) {
        await new Promise<void>((resolve, reject) => {
          socket.send(frame, {binary: true}, (error) => error ? reject(error) : resolve());
        });
      }
    } catch {
      cancel();
      return {error: 'unavailable'};
    }

    let transcript: string | undefined;
    const result = await requestForDriver<AudioReply>(driverId, 'audio_end', {
      last_seq: frames.length - 1,
    }, ({type, payload}) => {
      if (!isRecord(payload)) return;
      if (type === 'transcript' && typeof payload.text === 'string') {
        transcript = payload.text;
      } else if (type === 'assistant_message' && transcript !== undefined &&
          typeof payload.text === 'string' && typeof payload.speak === 'boolean') {
        return {transcript, text: payload.text, speak: payload.speak};
      }
    }, 45000, simulationTs);
    if ('error' in result) cancel();
    return result;
  };
  const queued = (state.audio ?? Promise.resolve()).then(run, run);
  state.audio = queued.catch(() => undefined);
  return queued;
}
