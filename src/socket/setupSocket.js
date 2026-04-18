import { parseClientMessage, extractCallIdForError } from '../validation/message.js';
import { generateVoiceReply } from '../services/gemini.js';
import { log } from '../logger.js';

const REPEAT_PROMPT = 'Sorry, could you please repeat that?';
const FALLBACK_ERROR = 'Sorry, something went wrong.';

function roomForCall(callId) {
  return `call:${callId}`;
}

/**
 * @param {import('socket.io').Server} io
 * @param {import('@google/genai').GoogleGenAI} geminiClient
 * @param {import('../context/callContext.js').CallContextStore} contextStore
 */
export function setupSocket(io, geminiClient, contextStore) {
  io.on('connection', (socket) => {
    log.info('Socket connected', { id: socket.id });

    socket.on('disconnect', (reason) => {
      log.info('Socket disconnected', { id: socket.id, reason });
    });

    socket.on('message', async (raw) => {
      const parsed = parseClientMessage(raw);
      if (!parsed.ok) {
        const call_id = extractCallIdForError(raw);
        const payload = { type: 'response', call_id, text: REPEAT_PROMPT };
        log.warn('Invalid message payload', { socketId: socket.id, raw });
        socket.emit('response', payload);
        return;
      }

      const { call_id, text, timestamp } = parsed;
      await socket.join(roomForCall(call_id));

      log.info('Message received', {
        socketId: socket.id,
        call_id,
        textLength: text.length,
        timestamp,
      });

      try {
        const prior = contextStore.getPriorContents(call_id);
        const reply = await generateVoiceReply(geminiClient, text, prior);
        contextStore.recordTurn(call_id, text, reply);

        const payload = { type: 'response', call_id, text: reply };
        io.to(roomForCall(call_id)).emit('response', payload);
      } catch (err) {
        log.error('Gemini request failed', err);
        const payload = { type: 'response', call_id, text: FALLBACK_ERROR };
        io.to(roomForCall(call_id)).emit('response', payload);
      }
    });
  });
}
