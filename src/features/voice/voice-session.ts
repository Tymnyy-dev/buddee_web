import type {KaldiRecognizer, Model} from 'vosk-browser';
import {voiceMark, voiceSpan} from './metrics';
import {defaultSelection, modelFiles, voiceRoot} from './models';
import type {VoiceSelection} from './models';
import {loadPhrase, savePhrase} from './speech-store';
import type {SpeechClip} from './speech-store';
import {commandGrammar, confirmationGrammar, startsWithWakeWord, stripWakeWord} from './commands';

export type VoiceProgress = (percent: number) => void;

const root = voiceRoot;
const sampleRate = 16000;
/** Models stay in memory this long after listening stops, then they are released. */
const idleModelTimeout = 10 * 60 * 1000;
const speechCacheSize = 30;
const minSentenceLength = 24;
/** Silence after speech that ends a request. */
const silenceTail = 0.9;
const minSpeechEnergy = 1e-4;
const maxSpeechEnergy = 3e-3;
const noiseMargin = 4;

/** Splits text into sentences for synthesis, merging very short pieces. */
function splitSentences(text: string) {
  const parts: string[] = [];
  for (const piece of text.split(/(?<=[.!?…])\s+/)) {
    const sentence = piece.trim();
    if (!sentence) continue;
    const last = parts.length - 1;
    if (last >= 0 && parts[last].length < minSentenceLength) parts[last] += ' ' + sentence;
    else parts.push(sentence);
  }
  if (parts.length > 1 && parts[parts.length - 1].length < minSentenceLength) {
    parts[parts.length - 2] += ' ' + parts.pop();
  }
  return parts;
}



type PendingJob = {
  resolve(value: unknown): void;
  reject(reason: Error): void;
};

class InferenceWorker {
  // Version the worker URL when its message format changes.
  private readonly worker = new Worker(root + 'inference.worker.js?v=3');
  private pending?: PendingJob;

  constructor(progress: VoiceProgress) {
    this.worker.onmessage = ({data}: MessageEvent<unknown>) => {
      if (typeof data !== 'object' || data === null) return;
      if ('progress' in data && typeof data.progress === 'number') {
        progress(data.progress);
      } else if ('error' in data) {
        this.pending?.reject(new Error(String(data.error)));
      } else if ('value' in data) {
        this.pending?.resolve(data.value);
      }
    };
    this.worker.onerror = () => this.pending?.reject(new Error('Speech worker failed'));
  }

  async run(message: object, transfer: Transferable[] = []) {
    if (this.pending) throw new Error('Speech worker is busy');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<unknown>((resolve, reject) => {
        this.pending = {resolve, reject};
        timeout = setTimeout(() => reject(new Error('Speech worker timed out')), 180000);
        this.worker.postMessage(message, transfer);
      });
    } finally {
      clearTimeout(timeout);
      this.pending = undefined;
    }
  }

  close() {
    this.worker.terminate();
    this.pending?.reject(new Error('Speech worker closed'));
  }
}

type VoiceAudioMode = 'auto' | 'playback' | 'play-and-record';

function setAudioMode(type: VoiceAudioMode) {
  const {audioSession} = navigator as Navigator & {audioSession?: {type: string}};
  // Safari uses the page's audio session to route microphone and speaker audio.
  try {
    if (audioSession && audioSession.type !== type) audioSession.type = type;
  } catch {
    // Audio routing is optional in browsers without a writable audio session.
  }
}

async function resumeAudio(context: AudioContext) {
  const running = () => context.state === 'running';
  if (running()) return;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      context.resume(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Playback blocked')), 1500);
      }),
    ]);
    if (!running()) throw new Error('Playback blocked');
  } finally {
    clearTimeout(timeout);
  }
}

function requestVoiceMicrophone() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return Promise.reject(new Error('Microphone unavailable'));
  }
  setAudioMode('play-and-record');
  return navigator.mediaDevices.getUserMedia({
    audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true},
  });
}

export type VoiceInput = {
  microphone: Promise<MediaStream>;
  context?: AudioContext;
  close(): void;
};

/** Requests the microphone and resumes Web Audio within the driver's click. */
export function prepareVoiceInput(openContext = true): VoiceInput {
  let context: AudioContext | undefined;
  const microphone = requestVoiceMicrophone();
  void microphone.catch(() => undefined);
  if (openContext && window.isSecureContext && typeof AudioContext !== 'undefined') {
    try {
      context = new AudioContext();
      void context.resume().catch(() => undefined);
    } catch {
      // The session reports unavailable audio if it cannot create a context.
    }
  }
  return {
    microphone,
    context,
    close() {
      void microphone.then((stream) => {
        stream.getTracks().forEach((track) => track.stop());
      }).catch(() => undefined);
      void context?.close().catch(() => undefined);
      setAudioMode('auto');
    },
  };
}

export type ListeningStatus = 'loading' | 'listening' | 'recording' | 'recognizing';

type Listener = {
  status(value: ListeningStatus): void;
  partial(text: string): void;
  command(text: string): void;
  requestStarted(): void;
  transcript(text: string): void;
  requestError(): void;
  captureError(error: unknown): void;
};

type RequestAudio = {
  samples: Float32Array;
  length: number;
  wakeEnd: number;
  speechEnd?: number;
};

function resample(input: Float32Array, sourceRate: number) {
  if (sourceRate === sampleRate) return input;
  const ratio = sourceRate / sampleRate;
  const output = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < output.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    output[i] = sum / (end - start);
  }
  return output;
}

export class VoiceSession {
  private context?: AudioContext;
  private vosk?: Model;
  private recognizer?: KaldiRecognizer;
  private whisper?: InferenceWorker;
  private warmup?: Promise<void>;
  private piper?: InferenceWorker;
  private piperWarmup?: Promise<void>;
  private readonly speechCache = new Map<string, SpeechClip>();
  private idleTimer?: ReturnType<typeof setTimeout>;
  private stream?: MediaStream;
  private source?: MediaStreamAudioSourceNode;
  private capture?: AudioWorkletNode;
  private readonly playback = new Set<AudioBufferSourceNode>();
  private cancelLoad?: () => void;
  private listener?: Listener;
  private request?: RequestAudio;
  private recent: Float32Array[] = [];
  private recentLength = 0;
  private confirmationOnly = false;
  private muted = false;
  private transcribing = false;
  private noiseFloor = minSpeechEnergy / noiseMargin;
  private generation = 0;

  constructor(
    private readonly progress: VoiceProgress,
    private models: VoiceSelection = defaultSelection,
  ) {}

  /**
   * Switches models. Only the engines whose model changed are released; they
   * load the new model the next time `start()` runs or speech is requested.
   */
  setModels(models: VoiceSelection) {
    const previous = this.models;
    this.models = models;
    if (models.vosk !== previous.vosk) {
      this.suspendVosk();
      this.vosk?.terminate();
      this.vosk = undefined;
    }
    if (models.whisper !== previous.whisper) {
      this.whisper?.close();
      this.whisper = undefined;
      this.warmup = undefined;
    }
    if (models.piper !== previous.piper) {
      this.piper?.close();
      this.piper = undefined;
      this.piperWarmup = undefined;
      this.speechCache.clear();
    }
  }

  async unlock() {
    this.context ??= new AudioContext();
    await resumeAudio(this.context);
  }

  async start(input: VoiceInput, listener: Listener) {
    const generation = ++this.generation;
    this.cancelIdleRelease();
    voiceMark('start');
    this.listener = listener;
    listener.status('loading');
    this.context ??= input.context;
    const stream = await input.microphone;
    if (generation !== this.generation) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', () => {
        if (generation === this.generation) listener.captureError(new Error('Microphone disconnected'));
      });
    }
    await this.unlock();
    if (generation !== this.generation) return;
    const context = this.context;
    if (!context?.audioWorklet) throw new Error('AudioWorklet unavailable');
    await Promise.all([context.audioWorklet.addModule(root + 'capture.worklet.js'), this.loadVosk(generation)]);
    if (generation !== this.generation) return;
    voiceSpan('Микрофон и Vosk готовы', 'start');
    this.source = context.createMediaStreamSource(stream);
    this.capture = new AudioWorkletNode(context, 'buddee-capture', {
      channelCount: 1, channelCountMode: 'explicit', numberOfOutputs: 0,
    });
    this.capture.port.onmessage = ({data}: MessageEvent<unknown>) => {
      if (data instanceof Float32Array) this.accept(resample(data, context.sampleRate));
    };
    this.capture.onprocessorerror = () => listener.captureError(new Error('Microphone processing failed'));
    if (stream.getAudioTracks().every((track) => track.readyState === 'ended')) {
      throw new Error('Microphone disconnected');
    }
    this.source.connect(this.capture);
    this.resumeVosk();
    this.preloadModels(generation);
  }

  /** Loads Whisper first, since a question needs it sooner, then Piper. */
  private preloadModels(generation: number) {
    this.preloadWhisper();
    const next = () => {
      if (generation === this.generation) this.preloadPiper();
    };
    void this.warmup?.then(next, next);
  }

  private async loadVosk(generation: number) {
    if (this.vosk?.ready) return;
    this.vosk?.terminate();
    this.vosk = undefined;
    const {Model} = await import('vosk-browser');
    if (generation !== this.generation) return;
    const model = new Model(location.origin + root + modelFiles(this.models).vosk, -1);
    this.vosk = model;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = () => reject(new Error('Vosk model unavailable'));
        this.cancelLoad = fail;
        timeout = setTimeout(fail, 180000);
        model.addEventListener('error', fail, {once: true});
        model.addEventListener('load', () => model.ready ? resolve() : fail(), {once: true});
      });
    } finally {
      clearTimeout(timeout);
      if (generation === this.generation) this.cancelLoad = undefined;
    }
  }

  private preloadWhisper() {
    this.warmup ??= this.loadWhisper();
    void this.warmup.catch(() => undefined);
  }

  private async loadWhisper() {
    const worker = new InferenceWorker(() => {});
    this.whisper = worker;
    voiceMark('whisper-load');
    try {
      await worker.run({type: 'loadWhisper', model: this.models.whisper});
      voiceSpan('Whisper загружен', 'whisper-load');
    } catch (error) {
      worker.close();
      if (this.whisper === worker) {
        this.whisper = undefined;
        this.warmup = undefined;
      }
      throw error;
    }
  }

  private preloadPiper() {
    this.piperWarmup ??= this.loadPiper();
    void this.piperWarmup.catch(() => undefined);
  }

  private async loadPiper() {
    const worker = this.piper ??= new InferenceWorker(this.progress);
    voiceMark('piper-load');
    try {
      await worker.run({type: 'loadPiper', voice: this.models.piper});
      voiceSpan('Piper загружен', 'piper-load');
    } catch (error) {
      if (this.piper === worker) {
        worker.close();
        this.piper = undefined;
        this.piperWarmup = undefined;
      }
      throw error;
    }
  }

  setConfirmationOnly(value: boolean) {
    if (value === this.confirmationOnly) return;
    this.confirmationOnly = value;
    if (this.recognizer) {
      this.suspendVosk();
      this.resumeVosk();
    }
  }

  private suspendVosk() {
    this.recognizer?.remove();
    this.recognizer = undefined;
    this.recent = [];
    this.recentLength = 0;
  }

  private resumeVosk() {
    if (!this.vosk?.ready || this.muted || this.request || this.transcribing || this.recognizer) return;
    const recognizer = new this.vosk.KaldiRecognizer(
      sampleRate, this.confirmationOnly ? confirmationGrammar : commandGrammar,
    );
    this.recognizer = recognizer;
    recognizer.on('partialresult', (message) => {
      if (this.recognizer !== recognizer || message.event !== 'partialresult') return;
      this.hear(message.result.partial, false);
    });
    recognizer.on('result', (message) => {
      if (this.recognizer !== recognizer || message.event !== 'result') return;
      this.hear(message.result.text, true);
    });
    recognizer.on('error', (error) => {
      if (this.recognizer === recognizer) this.listener?.captureError(error);
    });
    this.listener?.status('listening');
  }

  private hear(text: string, final: boolean) {
    this.listener?.partial(text);
    if (!this.confirmationOnly && startsWithWakeWord(text)) {
      const samples = new Float32Array(22 * sampleRate);
      let length = 0;
      for (const part of this.recent) {
        samples.set(part, length);
        length += part.length;
      }
      voiceMark('wake');
      this.request = {samples, length, wakeEnd: length};
      if (stripWakeWord(text).replaceAll('[unk]', '').trim()) this.request.speechEnd = length;
      this.suspendVosk();
      this.preloadWhisper();
      this.listener?.requestStarted();
      this.listener?.status('recording');
    } else if (final && text) {
      this.listener?.command(text);
    }
  }

  private measureEnergy(pcm: Float32Array) {
    let energy = 0;
    for (const sample of pcm) energy += sample * sample;
    return energy / pcm.length;
  }

  /** Follows the quietest recent level, so background noise raises the speech threshold. */
  private trackNoise(pcm: Float32Array) {
    const energy = this.measureEnergy(pcm);
    this.noiseFloor = energy < this.noiseFloor ? energy : this.noiseFloor * 1.002 + 1e-9;
  }

  private speechThreshold() {
    return Math.min(maxSpeechEnergy, Math.max(minSpeechEnergy, this.noiseFloor * noiseMargin));
  }

  private accept(pcm: Float32Array) {
    if (this.muted || this.transcribing || !pcm.length) return;
    const request = this.request;
    if (request) {
      const part = pcm.subarray(0, request.samples.length - request.length);
      request.samples.set(part, request.length);
      request.length += part.length;
      const elapsed = request.length - request.wakeEnd;
      const speech = this.measureEnergy(part) > this.speechThreshold();
      if (elapsed >= sampleRate / 4 && speech) {
        request.speechEnd = request.length;
      }
      if (request.speechEnd !== undefined &&
          (request.length - request.speechEnd >= silenceTail * sampleRate || elapsed >= 20 * sampleRate)) {
        void this.transcribeRequest(request);
      } else if (request.speechEnd === undefined && elapsed >= 5 * sampleRate) {
        this.request = undefined;
        this.listener?.partial('');
        this.resumeVosk();
      }
      return;
    }
    if (!this.recognizer) return;
    this.trackNoise(pcm);
    this.recent.push(pcm);
    this.recentLength += pcm.length;
    while (this.recentLength > 2 * sampleRate) this.recentLength -= this.recent.shift()!.length;
    this.recognizer.acceptWaveformFloat(pcm, sampleRate);
  }

  private async transcribeRequest(request: RequestAudio) {
    const generation = this.generation;
    this.request = undefined;
    this.transcribing = true;
    voiceMark('record-end');
    voiceSpan('Запись запроса', 'wake', 'record-end');
    this.listener?.status('recognizing');
    try {
      this.preloadWhisper();
      await this.warmup;
      if (generation !== this.generation || !this.whisper) return;
      const pcm = request.samples.slice(0, Math.min(request.length, request.speechEnd! + sampleRate / 4));
      const value = await this.whisper.run({type: 'transcribe', audio: pcm}, [pcm.buffer]);
      if (generation !== this.generation) return;
      voiceSpan('Whisper распознал', 'record-end');
      if (typeof value !== 'string') throw new Error('Invalid Whisper result');
      const text = stripWakeWord(value);
      if (text) {
        this.setConfirmationOnly(true);
        this.listener?.transcript(text);
      } else {
        this.listener?.requestError();
      }
    } catch {
      if (generation !== this.generation) return;
      this.whisper?.close();
      this.whisper = undefined;
      this.warmup = undefined;
      this.listener?.requestError();
    } finally {
      if (generation === this.generation) {
        this.transcribing = false;
        this.listener?.partial('');
        this.resumeVosk();
      }
    }
  }

  private remember(sentence: string, clip: SpeechClip) {
    this.speechCache.delete(sentence);
    this.speechCache.set(sentence, clip);
    if (this.speechCache.size > speechCacheSize) {
      this.speechCache.delete(this.speechCache.keys().next().value!);
    }
  }

  /** Returns the Piper worker once its model is ready. */
  private async piperWorker() {
    this.preloadPiper();
    await this.piperWarmup;
    if (!this.piper) throw new Error('Piper unavailable');
    return this.piper;
  }

  private async synthesize(sentence: string): Promise<SpeechClip> {
    const cached = this.speechCache.get(sentence) ?? await loadPhrase(this.models.piper, sentence);
    if (cached) {
      this.remember(sentence, cached);
      return cached;
    }
    const worker = await this.piperWorker();
    const result = await worker.run({type: 'speak', text: sentence});
    if (typeof result !== 'object' || result === null ||
        !('pcm' in result) || !(result.pcm instanceof Float32Array) ||
        !('sampleRate' in result) || typeof result.sampleRate !== 'number') {
      throw new Error('Invalid speech audio');
    }
    const clip = {pcm: result.pcm, sampleRate: result.sampleRate};
    this.remember(sentence, clip);
    void savePhrase(this.models.piper, sentence, clip);
    return clip;
  }

  /** Synthesizes sentence by sentence; the next one is prepared while the previous plays. */
  async speak(text: string) {
    const context = this.context;
    if (!context) throw new Error('Playback blocked');
    const generation = this.generation;
    setAudioMode(this.stream ? 'play-and-record' : 'playback');
    await resumeAudio(context);
    if (generation !== this.generation) return;
    this.muted = true;
    this.request = undefined;
    this.listener?.partial('');
    this.suspendVosk();
    voiceMark('speak-start');
    try {
      this.preloadPiper();
      let last: AudioBufferSourceNode | undefined;
      let startAt = 0;
      let first = true;
      for (const sentence of splitSentences(text)) {
        const clip = await this.synthesize(sentence);
        if (generation !== this.generation) return;
        await resumeAudio(context);
        if (generation !== this.generation) return;
        if (first) voiceSpan('Синтез первого предложения', 'speak-start');
        const buffer = context.createBuffer(1, clip.pcm.length, clip.sampleRate);
        buffer.getChannelData(0).set(clip.pcm);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        this.playback.add(source);
        source.onended = () => {
          source.disconnect();
          this.playback.delete(source);
        };
        startAt = Math.max(startAt, context.currentTime + 0.02);
        source.start(startAt);
        if (first) {
          first = false;
          voiceMark('first-audio');
          voiceSpan('Озвучка: до первого звука', 'speak-start', 'first-audio');
          voiceSpan('Конец записи → первый звук', 'record-end', 'first-audio');
        }
        startAt += buffer.duration;
        last = source;
      }
      if (last) {
        const final = last;
        await new Promise<void>((resolve, reject) => {
          if (!this.playback.has(final)) {
            resolve();
            return;
          }
          const ended = () => {
            context.removeEventListener('statechange', checkState);
            resolve();
          };
          const checkState = () => {
            if (generation !== this.generation) ended();
            else if (context.state !== 'running') {
              final.removeEventListener('ended', ended);
              context.removeEventListener('statechange', checkState);
              reject(new Error('Playback interrupted'));
            }
          };
          final.addEventListener('ended', ended, {once: true});
          context.addEventListener('statechange', checkState);
          checkState();
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    } catch (error) {
      if (generation !== this.generation) return;
      this.stopPlayback();
      if (this.piper) {
        this.piper.close();
        this.piper = undefined;
        this.piperWarmup = undefined;
      }
      throw error;
    } finally {
      if (generation === this.generation) {
        this.muted = false;
        this.resumeVosk();
      }
    }
  }

  private stopPlayback() {
    for (const source of this.playback) {
      try {
        source.stop();
      } catch {
        // The source may not have started yet.
      }
    }
    this.playback.clear();
  }

  private cancelIdleRelease() {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }

  private releaseModels() {
    this.cancelIdleRelease();
    this.vosk?.terminate();
    this.vosk = undefined;
    this.whisper?.close();
    this.whisper = undefined;
    this.warmup = undefined;
    this.piper?.close();
    this.piper = undefined;
    this.piperWarmup = undefined;
    this.speechCache.clear();
  }

  /**
   * Stops microphone capture but keeps the loaded models, so listening resumes
   * without reloading them. The models are released after a period of inactivity.
   */
  suspend(keepContext = false) {
    this.release(keepContext);
    this.cancelIdleRelease();
    this.idleTimer = setTimeout(() => this.releaseModels(), idleModelTimeout);
  }

  close(keepContext = false) {
    this.release(keepContext);
    this.releaseModels();
  }

  private release(keepContext: boolean) {
    this.generation++;
    this.listener = undefined;
    this.cancelLoad?.();
    this.cancelLoad = undefined;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    setAudioMode('auto');
    this.source?.disconnect();
    this.source = undefined;
    this.capture?.port.close();
    this.capture = undefined;
    this.stopPlayback();
    this.suspendVosk();
    this.request = undefined;
    this.muted = false;
    this.transcribing = false;
    this.confirmationOnly = false;
    if (!keepContext) {
      void this.context?.close().catch(() => undefined);
      this.context = undefined;
    }
  }
}
