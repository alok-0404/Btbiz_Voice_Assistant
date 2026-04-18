/**
 * Linear-interpolation resampler for **raw 16-bit signed PCM, mono, little-endian**.
 * Input and output buffers are sample-aligned (even byte length).
 * Suitable for telephony chunk sizes (e.g. 20 ms frames).
 *
 * @param {Buffer} inputBuf
 * @param {number} inRate
 * @param {number} outRate
 * @returns {Buffer}
 */
export function resamplePcm16Mono(inputBuf, inRate, outRate) {
  if (inRate === outRate) {
    return Buffer.from(inputBuf);
  }
  const inSamples = inputBuf.length / 2;
  if (inSamples < 1) {
    return Buffer.alloc(0);
  }

  const outSamples = Math.max(1, Math.round((inSamples * outRate) / inRate));
  const out = Buffer.alloc(outSamples * 2);

  for (let j = 0; j < outSamples; j++) {
    const srcPos = (j * inRate) / outRate;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(i0 + 1, inSamples - 1);
    const frac = srcPos - i0;
    const s0 = inputBuf.readInt16LE(i0 * 2);
    const s1 = inputBuf.readInt16LE(i1 * 2);
    const v = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-32768, Math.min(32767, Math.round(v)));
    out.writeInt16LE(clamped, j * 2);
  }

  return out;
}
