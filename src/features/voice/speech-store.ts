export type SpeechClip = {pcm: Float32Array; sampleRate: number};

const databaseName = 'buddee-voice';
const storeName = 'phrases';
const maxLength = 80;
const maxPhrases = 200;

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function wait<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Only short fixed phrases are stored; sentences with digits vary too much to repeat. */
export function isStorablePhrase(sentence: string) {
  return sentence.length <= maxLength && !/\d/.test(sentence);
}

function readClip(value: unknown): SpeechClip | undefined {
  if (typeof value === 'object' && value !== null &&
      'pcm' in value && value.pcm instanceof Float32Array &&
      'sampleRate' in value && typeof value.sampleRate === 'number') {
    return {pcm: value.pcm, sampleRate: value.sampleRate};
  }
}

/** Reads a synthesized phrase that survived a page reload. */
export async function loadPhrase(voice: string, sentence: string): Promise<SpeechClip | undefined> {
  if (!isStorablePhrase(sentence)) return;
  try {
    const database = await open();
    try {
      return readClip(await wait(database.transaction(storeName).objectStore(storeName)
        .get(`${voice}:${sentence}`)));
    } finally {
      database.close();
    }
  } catch {
    // Storage may be unavailable in private windows.
  }
}

/** Stores a synthesized phrase for later sessions. */
export async function savePhrase(voice: string, sentence: string, clip: SpeechClip) {
  if (!isStorablePhrase(sentence)) return;
  try {
    const database = await open();
    try {
      const store = database.transaction(storeName, 'readwrite').objectStore(storeName);
      if (await wait(store.count()) >= maxPhrases) return;
      store.put({pcm: clip.pcm.slice(), sampleRate: clip.sampleRate}, `${voice}:${sentence}`);
    } finally {
      database.close();
    }
  } catch {
    // The phrase is synthesized again next time.
  }
}
