/** @typedef {{ role: string, parts: { text: string }[] }} ContentMessage */

const MAX_TURNS = 6;

/**
 * Minimal in-memory conversation history per call_id (rolling window).
 */
export class CallContextStore {
  constructor() {
    /** @type {Map<string, ContentMessage[]>} */
    this._byCall = new Map();
  }

  /**
   * @param {string} callId
   * @returns {ContentMessage[]}
   */
  getPriorContents(callId) {
    return this._byCall.get(callId) ?? [];
  }

  /**
   * @param {string} callId
   * @param {string} userText
   * @param {string} assistantText
   */
  recordTurn(callId, userText, assistantText) {
    const prior = this._byCall.get(callId) ?? [];
    const next = [
      ...prior,
      { role: 'user', parts: [{ text: userText }] },
      { role: 'model', parts: [{ text: assistantText }] },
    ];
    while (next.length > MAX_TURNS * 2) {
      next.shift();
      next.shift();
    }
    this._byCall.set(callId, next);
  }
}
