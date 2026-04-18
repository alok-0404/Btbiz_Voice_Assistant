/**
 * Helpers for Gemini Live audio parts (inline PCM).
 */

/**
 * @param {string | undefined} mimeType
 * @param {number} fallback
 */
export function parseSampleRateFromMime(mimeType, fallback) {
  if (!mimeType) return fallback;
  const m = /rate=(\d+)/i.exec(mimeType);
  if (!m) return fallback;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * @param {unknown} msg
 * @param {number} fallbackRate
 * @returns {{ pcm: Buffer, sampleRate: number }[]}
 */
export function extractModelAudioChunks(msg, fallbackRate) {
  if (!msg || typeof msg !== 'object') {
    return [];
  }
  const parts = /** @type {{ serverContent?: { modelTurn?: { parts?: unknown[] } } }} */ (msg).serverContent?.modelTurn
    ?.parts;
  if (!parts?.length) {
    return [];
  }

  /** @type {{ pcm: Buffer, sampleRate: number }[]} */
  const chunks = [];

  for (const part of parts) {
    if (!part || typeof part !== 'object') {
      continue;
    }
    const id = /** @type {{ inlineData?: { data?: string, mimeType?: string } }} */ (part).inlineData;
    if (!id?.data || typeof id.data !== 'string') {
      continue;
    }
    const mime = id.mimeType ?? '';
    if (!mime.startsWith('audio/')) {
      continue;
    }
    const pcm = Buffer.from(id.data, 'base64');
    const sampleRate = parseSampleRateFromMime(mime, fallbackRate);
    chunks.push({ pcm, sampleRate });
  }

  return chunks;
}
