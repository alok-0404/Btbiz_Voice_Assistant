import { Modality } from '@google/genai';
import { mimeTypePcm16Le, normalizeToRawPcm16LeMono } from '../audio/pcmRaw.js';
import { resamplePcm16Mono } from '../audio/pcmResample.js';
import { AudioSocketFrameParser, encodeFrame, FrameType } from '../audiosocket/framing.js';
import { extractModelAudioChunks } from '../services/geminiLiveAudio.js';
import { log } from '../logger.js';

const LIVE_SYSTEM_INSTRUCTION = `You are a friendly Australian phone assistant on a live voice call.
Keep replies short and natural for spoken conversation.
Do not use lists, markdown, or special formatting.`;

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
  }

  start() {
    const remote = `${this.socket.remoteAddress}:${this.socket.remotePort}`;
    log.info('AudioSocket connection', { remote });

    this.socket.setNoDelay(true);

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

      if (this.phase === 'awaitingUuid') {
        if (frame.type === FrameType.UUID) {
          const callUuid = frame.payload.toString('hex');
          log.info('AudioSocket call UUID', { callUuid });
          this.phase = 'live';
          this._startingLive = this.openGeminiLive(callUuid);
          await this._startingLive;
        }
        continue;
      }

      if (frame.type === FrameType.PCM_8K && frame.payload.length > 0) {
        await this.sendUpstreamPcm(frame.payload);
      }
    }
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

    const raw8k = normalizeToRawPcm16LeMono(pcm8k);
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

    this.session.sendRealtimeInput({
      audio: {
        data: pcmForGemini.toString('base64'),
        mimeType: mimeTypePcm16Le(this.bridgeConfig.geminiInputHz),
      },
    });
  }

  /**
   * @param {Buffer} pcm8k
   */
  writePcmToAsterisk(pcm8k) {
    if (this.closed || this.socket.destroyed || pcm8k.length === 0) {
      return;
    }
    const frame = encodeFrame(FrameType.PCM_8K, pcm8k);
    this.socket.write(frame);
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
    if (!this.socket.destroyed) {
      this.socket.end();
    }
  }
}
