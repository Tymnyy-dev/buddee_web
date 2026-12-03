/** Rate the backend expects for voice recordings. */
export const audioSampleRate = 16000;

const bitrate = 20000;
const packetsPerFrame = 20;
const chunkSamples = audioSampleRate / 10;

/** Whether this browser can encode Opus with WebCodecs. */
export async function opusSupported() {
  if (typeof AudioEncoder === 'undefined') return false;
  try {
    return Boolean((await AudioEncoder.isConfigSupported(encoderConfig())).supported);
  } catch {
    return false;
  }
}

function encoderConfig(): AudioEncoderConfig {
  return {
    codec: 'opus',
    sampleRate: audioSampleRate,
    numberOfChannels: 1,
    bitrate,
    // `application` is missing from the DOM typings but supported by browsers.
    opus: {frameDuration: 20000, application: 'voip', usedtx: true} as OpusEncoderConfig,
  };
}

/** Encodes 16 kHz mono samples into Opus packets of 20 ms each. */
async function encodePackets(samples: Float32Array) {
  const packets: Uint8Array[] = [];
  let failure: unknown;
  const encoder = new AudioEncoder({
    output(chunk) {
      const packet = new Uint8Array(chunk.byteLength);
      chunk.copyTo(packet);
      packets.push(packet);
    },
    error(error) {
      failure = error;
    },
  });
  try {
    encoder.configure(encoderConfig());
    for (let offset = 0; offset < samples.length; offset += chunkSamples) {
      const part = samples.slice(offset, offset + chunkSamples);
      const data = new AudioData({
        format: 'f32',
        sampleRate: audioSampleRate,
        numberOfFrames: part.length,
        numberOfChannels: 1,
        timestamp: Math.round(offset * 1e6 / audioSampleRate),
        data: part,
      });
      encoder.encode(data);
      data.close();
    }
    await encoder.flush();
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (failure) throw failure;
  return packets;
}

/**
 * Builds the body of an audio request: backend frames
 * (`u16 seq | u8 count | (u8 len | opus packet) × count`), each preceded by
 * its `u16` length. Returns the body and the number of frames.
 */
export async function encodeRecording(samples: Float32Array) {
  const packets = await encodePackets(samples);
  if (!packets.length) throw new Error('Recording is empty');
  const frames: Uint8Array[] = [];
  for (let first = 0; first < packets.length; first += packetsPerFrame) {
    const group = packets.slice(first, first + packetsPerFrame);
    const size = group.reduce((sum, packet) => sum + 1 + packet.length, 3);
    const frame = new Uint8Array(2 + size);
    const view = new DataView(frame.buffer);
    view.setUint16(0, size);
    view.setUint16(2, frames.length);
    frame[4] = group.length;
    let offset = 5;
    for (const packet of group) {
      frame[offset++] = packet.length;
      frame.set(packet, offset);
      offset += packet.length;
    }
    frames.push(frame);
  }
  const body = new Uint8Array(frames.reduce((sum, frame) => sum + frame.length, 0));
  let offset = 0;
  for (const frame of frames) {
    body.set(frame, offset);
    offset += frame.length;
  }
  return {body, frames: frames.length};
}
