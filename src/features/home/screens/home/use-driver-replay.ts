import {useEffect, useState} from 'react';

import {parseReplayState, type ReplaySnapshot} from '@/features/driver/api/driver-replay';

/** Reads every replay snapshot until the feed unmounts or the device changes. */
export function useDriverReplay(endpoint: string, token: string) {
  const [state, setState] = useState<{token: string; snapshot: ReplaySnapshot | null}>();
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    let retry: ReturnType<typeof setTimeout> | undefined;

    async function subscribe() {
      try {
        const response = await fetch(endpoint, {
          headers: {Authorization: 'Bearer ' + token},
          signal,
        });
        if (response.status === 401 || response.status === 405) return;
        if (!response.ok || !response.body) throw new Error('Replay stream unavailable');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        try {
          let pending = '';
          while (!signal.aborted) {
            const {value, done} = await reader.read();
            if (done) break;
            pending += decoder.decode(value, {stream: true});
            const lines = pending.split('\n');
            pending = lines.pop() ?? '';
            for (const line of lines) {
              if (!line) continue;
              const snapshot = parseReplayState(JSON.parse(line));
              setState({token, snapshot});
            }
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
      } catch {
        // Reconnect to the current snapshot when the transport is restored.
      }
      if (!signal.aborted) retry = setTimeout(() => void subscribe(), 2000);
    }

    void subscribe();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [endpoint, token]);
  return state?.token === token ? state.snapshot : null;
}
