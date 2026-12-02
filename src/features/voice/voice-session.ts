import type {KaldiRecognizer, Model} from 'vosk-browser';
import {commandGrammar, confirmationGrammar, startsWithWakeWord, stripWakeWord} from './commands';

export type VoiceProgress = (percent: number) => void;

const root = `${process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? ''}/voice/v1/`;
const sampleRate = 16000;


type PendingJob = {
  resolve(value: unknown): void;
  reject(reason: Error): void;
};

class InferenceWorker {
  private readonly worker = new Worker(root + 'inference.worker.js');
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

function requestVoiceMicrophone() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return Promise.reject(new Error('Microphone unavailable'));
  }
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
  private stream?: MediaStream;
  private source?: MediaStreamAudioSourceNode;
  private capture?: AudioWorkletNode;
  private playback?: AudioBufferSourceNode;
  private cancelLoad?: () => void;
  private listener?: Listener;
  private request?: RequestAudio;
  private recent: Float32Array[] = [];
  private recentLength = 0;
  private confirmationOnly = false;
  private muted = false;
  private transcribing = false;
  private generation = 0;

  constructor(private readonly progress: VoiceProgress) {}

  async unlock() {
    this.context ??= new AudioContext();
    if (this.context.state !== 'running') await this.context.resume();
  }

  async start(input: VoiceInput, listener: Listener) {
    const generation = ++this.generation;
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
    this.preloadWhisper();
  }

  private async loadVosk(generation: number) {
    const {Model} = await import('vosk-browser');
    if (generation !== this.generation) return;
    const model = new Model(location.origin + root + 'vosk-model-small-ru-0.22.tar.gz', -1);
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
    try {
      await worker.run({type: 'loadWhisper'});
    } catch (error) {
      worker.close();
      if (this.whisper === worker) {
        this.whisper = undefined;
        this.warmup = undefined;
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

  private accept(pcm: Float32Array) {
    if (this.muted || this.transcribing || !pcm.length) return;
    const request = this.request;
    if (request) {
      const part = pcm.subarray(0, request.samples.length - request.length);
      request.samples.set(part, request.length);
      request.length += part.length;
      const elapsed = request.length - request.wakeEnd;
      let energy = 0;
      for (const sample of part) energy += sample * sample;
      if (elapsed >= sampleRate / 4 && energy > part.length * 0.00010) {
        request.speechEnd = request.length;
      }
      if (request.speechEnd !== undefined &&
          (request.length - request.speechEnd >= 1.2 * sampleRate || elapsed >= 20 * sampleRate)) {
        void this.transcribeRequest(request);
      } else if (request.speechEnd === undefined && elapsed >= 5 * sampleRate) {
        this.request = undefined;
        this.listener?.partial('');
        this.resumeVosk();
      }
      return;
    }
    if (!this.recognizer) return;
    this.recent.push(pcm);
    this.recentLength += pcm.length;
    while (this.recentLength > 2 * sampleRate) this.recentLength -= this.recent.shift()!.length;
    this.recognizer.acceptWaveformFloat(pcm, sampleRate);
  }

  private async transcribeRequest(request: RequestAudio) {
    const generation = this.generation;
    this.request = undefined;
    this.transcribing = true;
    this.listener?.status('recognizing');
    try {
      this.preloadWhisper();
      await this.warmup;
      if (generation !== this.generation || !this.whisper) return;
      const pcm = request.samples.slice(0, Math.min(request.length, request.speechEnd! + sampleRate / 4));
      const value = await this.whisper.run({type: 'transcribe', audio: pcm}, [pcm.buffer]);
      if (generation !== this.generation) return;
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

  async speak(text: string) {
    const context = this.context;
    if (!context || context.state !== 'running') throw new Error('Playback blocked');
    const generation = this.generation;
    this.muted = true;
    this.request = undefined;
    this.listener?.partial('');
    this.suspendVosk();
    let worker: InferenceWorker | undefined;
    try {
      worker = this.piper ??= new InferenceWorker(this.progress);
      const result = await worker.run({type: 'speak', text});
      if (generation !== this.generation) return;
      if (typeof result !== 'object' || result === null ||
          !('pcm' in result) || !(result.pcm instanceof Float32Array) ||
          !('sampleRate' in result) || typeof result.sampleRate !== 'number') {
        throw new Error('Invalid speech audio');
      }
      const buffer = context.createBuffer(1, result.pcm.length, result.sampleRate);
      buffer.getChannelData(0).set(result.pcm);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      this.playback = source;
      await new Promise<void>((resolve) => {
        source.onended = () => {
          source.disconnect();
          if (this.playback === source) this.playback = undefined;
          resolve();
        };
        source.start();
      });
      await new Promise((resolve) => setTimeout(resolve, 250));
    } catch (error) {
      if (this.piper === worker) {
        worker?.close();
        this.piper = undefined;
      }
      throw error;
    } finally {
      if (generation === this.generation) {
        this.muted = false;
        this.resumeVosk();
      }
    }
  }

  close(keepContext = false) {
    this.generation++;
    this.listener = undefined;
    this.cancelLoad?.();
    this.cancelLoad = undefined;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    this.source?.disconnect();
    this.source = undefined;
    this.capture?.port.close();
    this.capture = undefined;
    this.playback?.stop();
    this.playback = undefined;
    this.suspendVosk();
    this.vosk?.terminate();
    this.vosk = undefined;
    this.whisper?.close();
    this.whisper = undefined;
    this.warmup = undefined;
    this.piper?.close();
    this.piper = undefined;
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
