export {};

declare const AudioWorkletProcessor: {
  new(): {port: MessagePort};
};
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class BuddeeCapture extends AudioWorkletProcessor {
  private buffer = new Float32Array(1024);
  private offset = 0;

  process(inputs: Float32Array[][]) {
    const mono = inputs[0]?.[0];
    if (!mono) return true;
    for (let position = 0; position < mono.length;) {
      const length = Math.min(mono.length - position, this.buffer.length - this.offset);
      this.buffer.set(mono.subarray(position, position + length), this.offset);
      this.offset += length;
      position += length;
      if (this.offset === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer]);
        this.buffer = new Float32Array(1024);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('buddee-capture', BuddeeCapture);
