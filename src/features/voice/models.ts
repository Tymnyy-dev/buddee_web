/** Location of the speech assets served by the app. */
export const voiceRoot = `${process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? ''}/voice/v1/`;

export type VoiceModelKind = 'vosk' | 'whisper' | 'piper';

export type VoiceModelOption = {
  id: string;
  label: string;
  /** Approximate download size, shown to the driver. */
  size: string;
  note: string;
};

export type VoiceSelection = Record<VoiceModelKind, string>;

/**
 * Models that `voice:prepare` can place in `public/voice/v1`. The ids match
 * the file names (without extension) and the ids in `prepare.py`.
 */
export const voiceModels: Record<VoiceModelKind, readonly VoiceModelOption[]> = {
  vosk: [
    {id: 'vosk-model-small-ru-0.22', label: 'Vosk 0.22', size: '45 МБ', note: 'Основная'},
    {id: 'vosk-model-small-ru-0.4', label: 'Vosk 0.4', size: '40 МБ', note: 'Компактная'},
    {id: 'vosk-model-small-ru-0.15', label: 'Vosk 0.15', size: '42 МБ', note: 'Старая'},
    {id: 'vosk-model-small-ru-0.3', label: 'Vosk 0.3', size: '40 МБ', note: 'Компактная'},
  ],
  whisper: [
    {id: 'ggml-tiny-q5_1', label: 'Whisper tiny', size: '31 МБ', note: 'Быстрая'},
    {id: 'ggml-base-q5_1', label: 'Whisper base', size: '57 МБ', note: 'Точнее, медленнее'},
    {id: 'ggml-small-q5_1', label: 'Whisper small', size: '181 МБ', note: 'Самая точная, медленная'},
  ],
  piper: [
    {id: 'ru_RU-denis-medium', label: 'Денис', size: '63 МБ', note: 'Мужской'},
    {id: 'ru_RU-dmitri-medium', label: 'Дмитрий', size: '63 МБ', note: 'Мужской'},
    {id: 'ru_RU-ruslan-medium', label: 'Руслан', size: '63 МБ', note: 'Мужской'},
    {id: 'ru_RU-irina-medium', label: 'Ирина', size: '63 МБ', note: 'Женский'},
  ],
};

export const defaultSelection: VoiceSelection = {
  vosk: 'vosk-model-small-ru-0.22',
  whisper: 'ggml-tiny-q5_1',
  piper: 'ru_RU-denis-medium',
};

const storageKey = 'buddee-voice-models';
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedSelection = defaultSelection;
/** Used when browser storage is unavailable. */
let memorySelection: VoiceSelection | undefined;

function isKnown(kind: VoiceModelKind, id: unknown): id is string {
  return typeof id === 'string' && voiceModels[kind].some((option) => option.id === id);
}

/** Validates stored data; unknown or missing ids fall back to the defaults. */
export function parseSelection(raw: string | null): VoiceSelection {
  if (!raw) return defaultSelection;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return defaultSelection;
    const read = (kind: VoiceModelKind) => {
      const id = (value as Record<string, unknown>)[kind];
      return isKnown(kind, id) ? id : defaultSelection[kind];
    };
    return {vosk: read('vosk'), whisper: read('whisper'), piper: read('piper')};
  } catch {
    return defaultSelection;
  }
}

function readRaw() {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

/** Returns the stored choice; the same object is returned until the choice changes. */
export function readSelection(): VoiceSelection {
  const raw = readRaw();
  if (raw === null && memorySelection) return memorySelection;
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedSelection = parseSelection(raw);
  }
  return cachedSelection;
}

export function saveSelection(selection: VoiceSelection) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(selection));
  } catch {
    // The choice then applies only until the page reloads.
    memorySelection = selection;
  }
  listeners.forEach((listener) => listener());
}

export function subscribeSelection(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function getServerSelection() {
  return defaultSelection;
}

/** File names of the chosen models inside `public/voice/v1`. */
export function modelFiles(selection: VoiceSelection) {
  return {
    vosk: `${selection.vosk}.tar.gz`,
    whisper: `${selection.whisper}.bin`,
    piper: `${selection.piper}.onnx`,
    piperConfig: `${selection.piper}.onnx.json`,
  };
}
