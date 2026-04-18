/**
 * @param {unknown} raw
 * @returns {{ ok: true, call_id: string, text: string, timestamp?: number } | { ok: false, raw: unknown }}
 */
export function parseClientMessage(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return { ok: false, raw };
    }
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, raw };
  }

  const obj = /** @type {Record<string, unknown>} */ (data);

  if (obj.type !== 'message') {
    return { ok: false, raw };
  }

  const call_id =
    typeof obj.call_id === 'string' && obj.call_id.trim() ? obj.call_id.trim() : '';
  const text = typeof obj.text === 'string' ? obj.text.trim() : '';
  const timestamp =
    typeof obj.timestamp === 'number' && Number.isFinite(obj.timestamp)
      ? obj.timestamp
      : undefined;

  if (!call_id || !text) {
    return { ok: false, raw };
  }

  return { ok: true, call_id, text, timestamp };
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
export function extractCallIdForError(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '';
  const call_id = /** @type {Record<string, unknown>} */ (raw).call_id;
  return typeof call_id === 'string' ? call_id.trim() : '';
}
