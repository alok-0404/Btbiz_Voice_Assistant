/**
 * Raw PCM16 mono, little-endian — contract for Gemini Live realtime audio.
 * - Send path: transcode to PCM16 LE @ geminiInputHz before base64 + MIME.
 * - Return path: decode base64 → raw PCM16 LE @ model rate → resample → PCM16 LE @ 8 kHz for Asterisk.
 */

/**
 * If buffer is a WAV container, return the `data` chunk only; otherwise return as-is.
 * @param {Buffer} buf
 * @returns {Buffer}
 */
function stripWavDataChunkIfPresent(buf) {
  if (buf.length < 12) {
    return buf;
  }
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return buf;
  }
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const paddedSize = chunkSize + (chunkSize % 2);
    if (chunkId === 'data') {
      return buf.subarray(dataStart, dataStart + chunkSize);
    }
    offset = dataStart + paddedSize;
  }
  return buf;
}

/**
 * Ensures usable raw PCM16 LE mono: optional WAV unwrap, drop stray odd byte.
 * @param {Buffer} buf
 * @returns {Buffer}
 */
export function normalizeToRawPcm16LeMono(buf) {
  if (!buf || buf.length === 0) {
    return Buffer.alloc(0);
  }
  let b = stripWavDataChunkIfPresent(buf);
  if (b.length % 2 === 1) {
    b = b.subarray(0, b.length - 1);
  }
  return b;
}

/**
 * MIME for linear PCM (16-bit LE). Gemini Live expects raw PCM with rate in MIME.
 * @param {number} sampleRateHz
 */
export function mimeTypePcm16Le(sampleRateHz) {
  return `audio/L16;rate=${sampleRateHz}`;
}
