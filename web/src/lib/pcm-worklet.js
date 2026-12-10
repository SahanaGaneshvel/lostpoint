// AudioWorklet: mic audio (usually 48 kHz float) -> 16 kHz mono LINEAR16, ~100 ms per message.
// Bundled by Vite (`?worker&url`), so the import below is inlined.
import { downsample, floatTo16 } from './pcm.js';

const CHUNK = 1600; // 100 ms at 16 kHz

class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(CHUNK);
    this.len = 0;
    this.carry = new Float32Array(0);
    this.ratio = sampleRate / 16000;
    this.peak = 0;
    this.blocks = 0;
  }

  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) this.peak = Math.max(this.peak, Math.abs(ch[i]));
    // Keep leftover samples so the resampling ratio stays exact across 128-sample blocks.
    const joined = new Float32Array(this.carry.length + ch.length);
    joined.set(this.carry);
    joined.set(ch, this.carry.length);
    const whole = Math.floor(Math.floor(joined.length / this.ratio) * this.ratio);
    const pcm = floatTo16(downsample(joined.subarray(0, whole), sampleRate, 16000));
    this.carry = joined.slice(whole);
    for (let i = 0; i < pcm.length; i++) {
      this.buf[this.len++] = pcm[i];
      if (this.len === CHUNK) {
        this.port.postMessage({ pcm: this.buf.buffer, level: this.peak }, [this.buf.buffer]);
        this.buf = new Int16Array(CHUNK);
        this.len = 0;
        this.peak = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-16k', PcmProcessor);
