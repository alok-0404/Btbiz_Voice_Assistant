import { GoogleGenAI } from '@google/genai';

export const GEMINI_MODEL = 'gemini-2.0-flash';

const SYSTEM_INSTRUCTION = `You are a voice assistant for real-time phone conversations. Follow these rules strictly:
- Keep replies to one or two short sentences.
- Sound natural and conversational, suitable for spoken audio.
- Do not use markdown, bullet points, numbered lists, or any special formatting.
- Ask at most one question in your reply.
- Be helpful and concise.`;

/**
 * @param {string} apiKey
 */
export function createGeminiClient(apiKey) {
  return new GoogleGenAI({ apiKey });
}

/**
 * @param {import('@google/genai').GoogleGenAI} client
 * @param {string} userText
 * @param {import('../context/callContext.js').ContentMessage[]} priorContents
 */
export async function generateVoiceReply(client, userText, priorContents) {
  const contents = [...priorContents, { role: 'user', parts: [{ text: userText }] }];

  const response = await client.models.generateContent({
    model: GEMINI_MODEL,
    contents,
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.7,
      maxOutputTokens: 256,
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error('Empty model response');
  }
  return text;
}
