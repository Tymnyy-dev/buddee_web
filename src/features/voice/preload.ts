import {modelFiles, readSelection, voiceRoot} from './models';
import type {VoiceSelection} from './models';

/** Must match `cacheName` in `runtime/inference.worker.ts`, which reads Piper files from it. */
const cacheName = 'buddee-voice-v1';

/** Runtime files the Piper worker loads next to the voice model. */
const piperRuntime = [
  'ort.wasm.min.js',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'piper_phonemize.js',
  'piper_phonemize.data',
  'piper_phonemize.wasm',
];

const started = new Set<string>();

/** Stores a file in Cache Storage unless it is already there. */
async function warmCache(cache: Cache, url: string) {
  if (await cache.match(url)) return;
  const response = await fetch(url);
  if (response.ok) await cache.put(url, response);
}

/** Reads a file once so the browser keeps it in the HTTP cache (the asset is served as immutable). */
async function warmHttp(url: string) {
  const response = await fetch(url);
  if (response.ok) await response.arrayBuffer();
}

async function download(selection: VoiceSelection) {
  const files = modelFiles(selection);
  const resolve = (file: string) => new URL(voiceRoot + file, location.href).href;
  const tasks: Promise<unknown>[] = [warmHttp(resolve(files.vosk))];
  try {
    const cache = await caches.open(cacheName);
    tasks.push(...[files.piper, files.piperConfig].map((file) => warmCache(cache, resolve(file))));
  } catch {
    // Without Cache Storage the worker downloads the voice itself.
  }
  tasks.push(...piperRuntime.map((file) => warmHttp(resolve(file))));
  await Promise.allSettled(tasks);
}

/**
 * Downloads the selected Vosk and Piper files in the background when the page
 * opens, so starting the assistant does not wait for the network. Failures are
 * ignored: the session downloads whatever is missing when it needs it.
 */
export function preloadVoiceModels(selection: VoiceSelection = readSelection()) {
  const key = `${selection.vosk}|${selection.piper}`;
  if (started.has(key)) return;
  started.add(key);
  void download(selection).catch(() => started.delete(key));
}
