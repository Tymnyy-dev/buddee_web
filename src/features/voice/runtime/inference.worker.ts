/// <reference lib="webworker" />
import type * as Ort from 'onnxruntime-web';

type WorkerRequest =
  | {type: 'loadPiper'; voice: string}
  | {type: 'speak'; text: string};

type VoiceConfig = {
  audio: {sample_rate: number};
  espeak: {voice: string};
  inference: {noise_scale: number; length_scale: number; noise_w: number};
};

declare function createPiperPhonemize(options: {
  locateFile(name: string): string;
  print(line: string): void;
  noInitialRun: boolean;
}): Promise<{callMain(args: string[]): void}>;
declare const ort: typeof Ort;

const worker = self as unknown as DedicatedWorkerGlobalScope;
const root = new URL('./', worker.location.href);
const asset = (file: string) => new URL(file, root).href;
let piper: {session: Ort.InferenceSession; config: VoiceConfig} | undefined;
let phonemizer: Awaited<ReturnType<typeof createPiperPhonemize>> | undefined;
let phonemeIds: number[] = [];

const cacheName = 'buddee-voice-v1';
/** Shortens pronunciation a little: the voice speaks 10% faster and synthesis has less audio to produce. */
const speechRate = 0.9;

/** Reads a speech asset from Cache Storage, which outlives HTTP cache eviction. */
async function fetchAsset(file: string) {
  const url = asset(file);
  let cache: Cache | undefined;
  try {
    cache = await caches.open(cacheName);
    const cached = await cache.match(url);
    if (cached) return cached;
  } catch {
    cache = undefined;
  }
  const response = await fetch(url);
  if (response.ok && cache) {
    // The copy is stored while the original body is being read.
    void cache.put(url, response.clone()).catch(() => undefined);
  }
  return response;
}

async function download(file: string) {
  const response = await fetchAsset(file);
  if (!response.ok) throw new Error('Missing speech asset: ' + file);
  const expected = Number(response.headers.get('content-length'));
  if (!response.body || !expected || response.headers.has('content-encoding')) {
    return new Uint8Array(await response.arrayBuffer());
  }
  const data = new Uint8Array(expected);
  const reader = response.body.getReader();
  let loaded = 0;
  let progress = -1;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    data.set(value, loaded);
    loaded += value.length;
    const next = Math.floor(100 * loaded / expected);
    if (progress !== next) {
      progress = next;
      worker.postMessage({progress});
    }
  }
  if (loaded !== expected) throw new Error('Incomplete speech asset: ' + file);
  return data;
}

function readVoiceConfig(value: unknown): VoiceConfig {
  if (typeof value === 'object' && value !== null &&
      'audio' in value && typeof value.audio === 'object' && value.audio !== null &&
      'sample_rate' in value.audio && typeof value.audio.sample_rate === 'number' &&
      'espeak' in value && typeof value.espeak === 'object' && value.espeak !== null &&
      'voice' in value.espeak && typeof value.espeak.voice === 'string' &&
      'inference' in value && typeof value.inference === 'object' && value.inference !== null &&
      'noise_scale' in value.inference && typeof value.inference.noise_scale === 'number' &&
      'length_scale' in value.inference && typeof value.inference.length_scale === 'number' &&
      'noise_w' in value.inference && typeof value.inference.noise_w === 'number') {
    return {
      audio: {sample_rate: value.audio.sample_rate},
      espeak: {voice: value.espeak.voice},
      inference: {
        noise_scale: value.inference.noise_scale,
        length_scale: value.inference.length_scale,
        noise_w: value.inference.noise_w,
      },
    };
  }
  throw new Error('Invalid Piper voice configuration');
}

let piperLoading: Promise<void> | undefined;

function loadPiper(voice: string) {
  piperLoading ??= initPiper(voice).catch((error: unknown) => {
    piperLoading = undefined;
    throw error;
  });
  return piperLoading;
}

async function initPiper(voice: string) {
  worker.importScripts(asset('ort.wasm.min.js'), asset('piper_phonemize.js'));
  // Several threads need cross-origin isolation (COOP/COEP headers); otherwise stay single-threaded.
  ort.env.wasm.numThreads = worker.crossOriginIsolated ?
    Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1)) : 1;
  ort.env.wasm.wasmPaths = root.href;
  const [model, configText] = await Promise.all([
    download(`${voice}.onnx`),
    fetchAsset(`${voice}.onnx.json`).then((response) => {
      if (!response.ok) throw new Error('Missing Piper voice configuration');
      return response.text();
    }),
  ]);
  const config = readVoiceConfig(JSON.parse(configText));
  const session = await ort.InferenceSession.create(model, {executionProviders: ['wasm']});
  piper = {config, session};
  phonemizer ??= await createPiperPhonemize({
    locateFile: asset,
    noInitialRun: true,
    print(line) {
      const row: unknown = JSON.parse(line);
      if (typeof row === 'object' && row !== null && 'phoneme_ids' in row &&
          Array.isArray(row.phoneme_ids) && row.phoneme_ids.every(Number.isInteger)) {
        phonemeIds.push(...row.phoneme_ids);
      }
    },
  });
}

async function speak(text: string) {
  if (!piper || !phonemizer) throw new Error('Piper is not loaded');
  const {config, session} = piper;
  phonemeIds = [];
  phonemizer.callMain([
    '-l', config.espeak.voice, '--input', JSON.stringify([{text}]),
    '--espeak_data', '/espeak-ng-data',
  ]);
  if (!phonemeIds.length) throw new Error('No phonemes');
  const ids = BigInt64Array.from(phonemeIds.map((id) => BigInt(id)));
  const {output} = await session.run({
    input: new ort.Tensor('int64', ids, [1, ids.length]),
    input_lengths: new ort.Tensor('int64', [BigInt(ids.length)], [1]),
    scales: new ort.Tensor('float32', [
      config.inference.noise_scale, config.inference.length_scale * speechRate, config.inference.noise_w,
    ], [3]),
  });
  if (!(output.data instanceof Float32Array)) throw new Error('Invalid Piper output');
  const pcm = output.data.slice();
  worker.postMessage({value: {pcm, sampleRate: config.audio.sample_rate}}, [pcm.buffer]);
}

worker.onmessage = async ({data}: MessageEvent<WorkerRequest>) => {
  try {
    switch (data.type) {
      case 'loadPiper':
        await loadPiper(data.voice);
        worker.postMessage({value: true});
        break;
      case 'speak':
        await speak(data.text);
        break;
    }
  } catch (error) {
    worker.postMessage({error: String(error)});
  }
};
