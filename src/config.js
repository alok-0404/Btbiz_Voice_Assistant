import dotenv from 'dotenv';

dotenv.config();

const DEFAULT_PORT = 3000;

function parsePort(value) {
  if (value === undefined || value === '') return DEFAULT_PORT;
  const n = Number.parseInt(String(value), 10);
  if (!Number.isFinite(n) || n < 1 || n > 65535) {
    throw new Error(`Invalid PORT: ${value}`);
  }
  return n;
}

function parseCorsOrigins(value) {
  if (!value || value === '*') return true;
  const list = String(value)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0) return true;
  return list;
}

/** @returns {number | null} null = disabled */
function parseOptionalListenPort(value, defaultValue) {
  if (value === undefined || value === '' || value === null) {
    return defaultValue;
  }
  const n = Number.parseInt(String(value), 10);
  if (!Number.isFinite(n) || n < 0) {
    return null;
  }
  if (n === 0) {
    return null;
  }
  return n;
}

function parsePositiveInt(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n) || n < 1) {
    return fallback;
  }
  return n;
}

/**
 * @returns {{
 *   port: number,
 *   geminiApiKey: string,
 *   corsOrigin: boolean | string[],
 *   audiosocketPort: number | null,
 *   geminiLiveModel: string,
 *   asteriskPcmHz: number,
 *   geminiInputHz: number,
 *   geminiOutputHz: number,
 * }}
 */
export function loadConfig() {
  const geminiApiKey = process.env.GEMINI_API_KEY;
  if (!geminiApiKey || !String(geminiApiKey).trim()) {
    throw new Error('GEMINI_API_KEY is required');
  }

  return {
    port: parsePort(process.env.PORT),
    geminiApiKey: String(geminiApiKey).trim(),
    corsOrigin: parseCorsOrigins(process.env.CORS_ORIGIN),
    audiosocketPort: parseOptionalListenPort(process.env.AUDIOSOCKET_PORT, 9092),
    geminiLiveModel:
      String(process.env.GEMINI_LIVE_MODEL || 'gemini-3.1-flash-live-preview').trim() ||
      'gemini-3.1-flash-live-preview',
    asteriskPcmHz: 8000,
    geminiInputHz: parsePositiveInt(process.env.GEMINI_INPUT_HZ, 16000),
    geminiOutputHz: parsePositiveInt(process.env.GEMINI_OUTPUT_HZ, 24000),
  };
}
