import { Modality } from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';
import { mimeTypePcm16Le, normalizeToRawPcm16LeMono } from '../audio/pcmRaw.js';
import { resamplePcm16Mono } from '../audio/pcmResample.js';
import { AudioSocketFrameParser, encodeFrame, FrameType } from '../audiosocket/framing.js';
import { extractModelAudioChunks } from '../services/geminiLiveAudio.js';
import { log } from '../logger.js';

const LIVE_SYSTEM_INSTRUCTION = `You are a friendly Australian phone assistant on a live voice call.
Keep replies short and natural for spoken conversation.
Do not use lists, markdown, or special formatting.`;
const FRAME_INTERVAL_MS = 20;
const BYTES_PER_SAMPLE_PCM16 = 2;
const GEMINI_SEND_CHUNK_MS = 100;
const INITIAL_SILENCE_FRAMES = 5;
const RECORDINGS_DIR = path.resolve(process.cwd(), 'recordings');

function ulawToLinear(uVal) {
  const u = (~uVal) & 0xff;
  let t = ((u & 0x0f) << 3) + 0x84;
  t <<= (u & 0x70) >> 4;
  return (u & 0x80) !== 0 ? 0x84 - t : t - 0x84;
}

/**
 * Asterisk should send PCM16LE for AudioSocket 0x10, but some setups leak G.711 u-law.
 * If payload is exactly 160 bytes (20 ms @ 8k), decode as a compatibility fallback.
 * @param {Buffer} payload
 * @returns {Buffer}
 */
function decodeUlawCompat(payload) {
  if (payload.length !== 160) {
    return payload;
  }
  const out = Buffer.allocUnsafe(payload.length * 2);
  for (let i = 0; i < payload.length; i++) {
    out.writeInt16LE(ulawToLinear(payload[i]), i * 2);
  }
  return out;
}

/**
 * @typedef {{
 *   geminiLiveModel: string,
 *   asteriskPcmHz: number,
 *   geminiInputHz: number,
 *   geminiOutputHz: number,
 * }} LiveBridgeConfig
 */

/**
 * One TCP AudioSocket connection bridged to Gemini Live (bidirectional PCM).
 */
export class LiveVoiceBridge {
  /**
   * @param {import('node:net').Socket} socket
   * @param {import('@google/genai').GoogleGenAI} genai
   * @param {LiveBridgeConfig} bridgeConfig
   */
  constructor(socket, genai, bridgeConfig) {
    this.socket = socket;
    this.genai = genai;
    this.bridgeConfig = bridgeConfig;
    this.parser = new AudioSocketFrameParser();
    /** @type {import('@google/genai').Session | null} */
    this.session = null;
    this.closed = false;
    /** @type {'awaitingUuid' | 'live'} */
    this.phase = 'awaitingUuid';
    /** @type {Promise<void> | null} */
    this._startingLive = null;
    this.asteriskFrameBytes = Math.floor(
      (this.bridgeConfig.asteriskPcmHz * BYTES_PER_SAMPLE_PCM16 * FRAME_INTERVAL_MS) / 1000,
    );
    this.geminiFrameBytes = Math.floor(
      (this.bridgeConfig.geminiInputHz * BYTES_PER_SAMPLE_PCM16 * FRAME_INTERVAL_MS) / 1000,
    );
    this.geminiBatchBytes = this.geminiFrameBytes * Math.max(1, Math.floor(GEMINI_SEND_CHUNK_MS / FRAME_INTERVAL_MS));
    /** @type {Buffer} */
    this._toAsteriskBuffer = Buffer.alloc(0);
    /** @type {Buffer} */
    this._toGeminiBuffer = Buffer.alloc(0);
    /** @type {NodeJS.Timeout | null} */
    this._asteriskFlushTimer = null;
    /** @type {NodeJS.Timeout | null} */
    this._geminiFlushTimer = null;
    /** @type {string | null} */
    this.callUuid = null;
    /** @type {import('node:fs').WriteStream | null} */
    this._asteriskOutWriter = null;
    this._recordingStartTs = Date.now();
    this._silencePrimingLeft = INITIAL_SILENCE_FRAMES;
  }

  start() {
    const remote = `${this.socket.remoteAddress}:${this.socket.remotePort}`;
    log.info('AudioSocket connection', { remote });

    this.socket.setNoDelay(true);
    this.startPacingLoops();

    this.socket.on('data', (chunk) => {
      void this.handleSocketData(chunk);
    });

    this.socket.on('error', (err) => {
      log.error('AudioSocket socket error', err);
      void this.stop();
    });

    this.socket.on('close', () => {
      void this.stop();
    });
  }

  startPacingLoops() {
    this._asteriskFlushTimer = setInterval(() => {
      void this.flushAsteriskFrame();
    }, FRAME_INTERVAL_MS);

    this._geminiFlushTimer = setInterval(() => {
      void this.flushGeminiFrame();
    }, FRAME_INTERVAL_MS);
  }

  /**
   * @param {Buffer} chunk
   */
  async handleSocketData(chunk) {
    if (this.closed) {
      return;
    }

    const frames = this.parser.push(chunk);

    for (const frame of frames) {
      if (frame.type === FrameType.TERMINATE) {
        log.info('AudioSocket terminate frame');
        await this.stop();
        return;
      }

      if (frame.type === FrameType.DTMF) {
        this.handleDtmf(frame.payload);
        continue;
      }

      if (this.phase === 'awaitingUuid') {
        if (frame.type === FrameType.UUID) {
          if (frame.payload.length !== 16) {
            log.error('Invalid AudioSocket UUID payload length', {
              expected: 16,
              received: frame.payload.length,
            });
            await this.stop();
            return;
          }
          const callUuid = frame.payload.toString('hex');
          this.callUuid = callUuid;
          log.info('AudioSocket call UUID', { callUuid });
          this.phase = 'live';
          this._startingLive = this.openGeminiLive(callUuid);
          await this._startingLive;
        } else {
          log.info('Ignoring pre-UUID AudioSocket frame', { type: frame.type });
        }
        continue;
      }

      if (frame.type === FrameType.PCM_8K && frame.payload.length > 0) {
        await this.sendUpstreamPcm(frame.payload);
      } else if (frame.type === FrameType.UUID) {
        log.info('Ignoring duplicate AudioSocket UUID frame');
      } else if (frame.type !== FrameType.PCM_8K) {
        log.info('Ignoring unsupported AudioSocket frame type', { type: frame.type });
      }
    }
  }

  /**
   * @param {Buffer} payload
   */
  handleDtmf(payload) {
    if (payload.length === 0) {
      return;
    }
    const dtmf = payload.subarray(0, 1).toString('ascii');
    log.info('AudioSocket DTMF received', { dtmf });
  }

  /**
   * @param {string} callUuid
   */
  async openGeminiLive(callUuid) {
    const { geminiLiveModel, asteriskPcmHz, geminiInputHz, geminiOutputHz } = this.bridgeConfig;

    try {
      this.session = await this.genai.live.connect({
        model: geminiLiveModel,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: LIVE_SYSTEM_INSTRUCTION,
        },
        callbacks: {
          onopen: () => {
            log.info('Gemini Live WebSocket open', { callUuid });
          },
          onmessage: (msg) => {
            try {
              const chunks = extractModelAudioChunks(msg, geminiOutputHz);
              for (const { pcm, sampleRate } of chunks) {
                const rawLe = normalizeToRawPcm16LeMono(pcm);
                if (rawLe.length === 0) {
                  continue;
                }
                const to8k = resamplePcm16Mono(rawLe, sampleRate, asteriskPcmHz);
                const outLe = normalizeToRawPcm16LeMono(to8k);
                this.writePcmToAsterisk(outLe);
              }
            } catch (e) {
              log.error('Gemini Live message handling error', e);
            }
          },
          onerror: (e) => {
            log.error('Gemini Live WebSocket error', e.error ?? e);
          },
          onclose: (e) => {
            log.info('Gemini Live WebSocket closed', {
              callUuid,
              code: e.code,
              reason: e.reason,
            });
            void this.stop();
          },
        },
      });
    } catch (e) {
      log.error('Failed to connect Gemini Live', e);
      await this.stop();
    }
  }

  /**
   * @param {Buffer} pcm8k
   */
  async sendUpstreamPcm(pcm8k) {
    if (this.closed) {
      return;
    }
    if (this._startingLive) {
      await this._startingLive;
    }
    if (!this.session) {
      return;
    }

    const raw8k = normalizeToRawPcm16LeMono(decodeUlawCompat(pcm8k));
    if (raw8k.length === 0) {
      return;
    }

    const pcm16k = resamplePcm16Mono(
      raw8k,
      this.bridgeConfig.asteriskPcmHz,
      this.bridgeConfig.geminiInputHz,
    );
    const pcmForGemini = normalizeToRawPcm16LeMono(pcm16k);
    if (pcmForGemini.length === 0) {
      return;
    }

    this._toGeminiBuffer = Buffer.concat([this._toGeminiBuffer, pcmForGemini]);
  }

  async flushGeminiFrame() {
    if (this.closed || !this.session || this.geminiFrameBytes < 1) {
      return;
    }
    if (this._toGeminiBuffer.length < this.geminiBatchBytes) {
      return;
    }

    const frame = Buffer.from(this._toGeminiBuffer.subarray(0, this.geminiBatchBytes));
    this._toGeminiBuffer = Buffer.from(this._toGeminiBuffer.subarray(this.geminiBatchBytes));

    this.session.sendRealtimeInput({
      audio: {
        data: frame.toString('base64'),
        mimeType: mimeTypePcm16Le(this.bridgeConfig.geminiInputHz),
      },
    });
  }

  /**
   * @param {Buffer} pcm8k
   */
  writePcmToAsterisk(pcm8k) {
    if (this.closed || pcm8k.length === 0) {
      return;
    }
    this._toAsteriskBuffer = Buffer.concat([this._toAsteriskBuffer, pcm8k]);
  }

  async flushAsteriskFrame() {
    if (this.closed || this.socket.destroyed || this.asteriskFrameBytes < 1) {
      return;
    }
    if (this.phase !== 'live') {
      return;
    }
    /** @type {Buffer} */
    let pcm8k;
    if (this._silencePrimingLeft > 0) {
      this._silencePrimingLeft -= 1;
      pcm8k = Buffer.alloc(this.asteriskFrameBytes);
    } else if (this._toAsteriskBuffer.length >= this.asteriskFrameBytes) {
      pcm8k = Buffer.from(this._toAsteriskBuffer.subarray(0, this.asteriskFrameBytes));
      this._toAsteriskBuffer = Buffer.from(this._toAsteriskBuffer.subarray(this.asteriskFrameBytes));
    } else if (this._toAsteriskBuffer.length > 0) {
      pcm8k = Buffer.alloc(this.asteriskFrameBytes);
      this._toAsteriskBuffer.copy(pcm8k, 0, 0, this._toAsteriskBuffer.length);
      this._toAsteriskBuffer = Buffer.alloc(0);
    } else {
      pcm8k = Buffer.alloc(this.asteriskFrameBytes);
    }
    this.writeAsteriskOutRecord(pcm8k);
    const frame = encodeFrame(FrameType.PCM_8K, pcm8k);
    this.socket.write(frame);
  }

  initAsteriskOutRecordWriter() {
    if (this._asteriskOutWriter) {
      return;
    }
    try {
      fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
      const callId = this.callUuid ?? 'unknown-call';
      const fileName = `asterisk-out-${callId}-${this._recordingStartTs}.s16le`;
      const filePath = path.join(RECORDINGS_DIR, fileName);
      this._asteriskOutWriter = fs.createWriteStream(filePath, { flags: 'a' });
      log.info('Recording outbound Asterisk PCM', { filePath, format: 's16le/8000/mono' });
    } catch (err) {
      log.error('Failed to initialize outbound PCM recorder', err);
      this._asteriskOutWriter = null;
    }
  }

  /**
   * @param {Buffer} pcm8k
   */
  writeAsteriskOutRecord(pcm8k) {
    if (pcm8k.length === 0) {
      return;
    }
    if (!this._asteriskOutWriter) {
      this.initAsteriskOutRecordWriter();
    }
    if (!this._asteriskOutWriter) {
      return;
    }
    this._asteriskOutWriter.write(pcm8k);
  }

  async stop() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      this.session?.close();
    } catch {
      /* ignore */
    }
    this.session = null;
    if (this._asteriskFlushTimer) {
      clearInterval(this._asteriskFlushTimer);
      this._asteriskFlushTimer = null;
    }
    if (this._geminiFlushTimer) {
      clearInterval(this._geminiFlushTimer);
      this._geminiFlushTimer = null;
    }
    if (this._asteriskOutWriter) {
      this._asteriskOutWriter.end();
      this._asteriskOutWriter = null;
    }
    if (!this.socket.destroyed) {
      this.socket.end();
    }
  }
}
