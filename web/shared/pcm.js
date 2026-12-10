// Pure audio helpers shared by the AudioWorklet and the server tests.

/** Averages input samples into outRate buckets (simple low-pass + decimate). */
export function downsample(input, inRate, outRate = 16000) {
  if (inRate === outRate) return Float32Array.from(input);
  const ratio = inRate / outRate;
  const outLength = Math.floor(input.length / ratio);
  const out = new Float32Array(outLength);
  let pos = 0;
  for (let i = 0; i < outLength; i++) {
    const end = Math.min(input.length, Math.round((i + 1) * ratio));
    let sum = 0;
    let n = 0;
    for (; pos < end; pos++) {
      sum += input[pos];
      n++;
    }
    out[i] = n ? sum / n : 0;
  }
  return out;
}

/** Float32 [-1, 1] to signed 16-bit little-endian PCM (LINEAR16). */
export function floatTo16(input) {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}
