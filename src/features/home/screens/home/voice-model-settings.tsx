'use client';

import {useEffect, useState, useSyncExternalStore} from 'react';
import {
  defaultSelection, getServerSelection, modelFiles, readSelection, subscribeSelection, voiceModels, voiceRoot,
} from '@/features/voice/models';
import type {VoiceModelKind, VoiceSelection} from '@/features/voice/models';
import styles from './home-screen.module.css';

const titles: Record<VoiceModelKind, string> = {
  vosk: 'Vosk: слово «Бадди» и команды',
  whisper: 'Whisper: свободные вопросы',
  piper: 'Piper: голос ответа',
};

type Available = Partial<Record<VoiceModelKind, string[]>>;

function readAvailable(value: unknown): Available {
  const result: Available = {};
  if (typeof value !== 'object' || value === null) return result;
  for (const kind of Object.keys(voiceModels) as VoiceModelKind[]) {
    const ids = (value as Record<string, unknown>)[kind];
    if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) result[kind] = ids;
  }
  return result;
}

type Props = {
  disabled?: boolean;
  onChange(selection: VoiceSelection): void;
};

/** Lets the driver pick which speech models are used. */
export function VoiceModelSettings({disabled, onChange}: Props) {
  const selection = useSyncExternalStore(subscribeSelection, readSelection, getServerSelection);
  const [available, setAvailable] = useState<Available>({});

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    const kinds = Object.keys(voiceModels) as VoiceModelKind[];
    /** Fallback for deployments without models.json: ask the server which files exist. */
    async function probe(): Promise<Available> {
      const result: Available = {};
      await Promise.all(kinds.map(async (kind) => {
        const checks = await Promise.all(voiceModels[kind].map(async ({id}) => {
          const file = modelFiles({...defaultSelection, [kind]: id})[kind];
          try {
            const response = await fetch(voiceRoot + file, {method: 'HEAD', signal});
            return response.ok ? id : undefined;
          } catch {
            return undefined;
          }
        }));
        const ids = checks.filter((id): id is string => id !== undefined);
        // An empty answer means the probe itself failed, so keep the full list.
        if (ids.length) result[kind] = ids;
      }));
      return result;
    }
    fetch(voiceRoot + 'models.json', {cache: 'no-cache', signal})
      .then((response) => response.ok ? response.json() as Promise<unknown> : undefined)
      .then((value) => value === undefined ? probe() : readAvailable(value))
      .then((value) => { if (!signal.aborted) setAvailable(value); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  return (
    <div className={styles.voiceModels}>
      {(Object.keys(voiceModels) as VoiceModelKind[]).map((kind) => {
        const installed = available[kind];
        const options = voiceModels[kind].filter(({id}) =>
          !installed || installed.includes(id) || id === selection[kind]);
        return (
          <label key={kind}>
            {titles[kind]}
            <select value={selection[kind]} disabled={disabled}
              onChange={(event) => onChange({...selection, [kind]: event.target.value})}>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} · {option.size} · {option.note}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}
