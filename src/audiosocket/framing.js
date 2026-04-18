/** @see https://docs.asterisk.org/Configuration/Channel-Drivers/AudioSocket/ */

export const FrameType = {
  TERMINATE: 0x00,
  UUID: 0x01,
  DTMF: 0x03,
  PCM_8K: 0x10,
};

/**
 * @typedef {{ type: number, payload: Buffer }} AudioSocketFrame
 */

export class AudioSocketFrameParser {
  constructor() {
    /** @type {Buffer} */
    this._buf = Buffer.alloc(0);
  }

  /**
   * @param {Buffer} chunk
   * @returns {AudioSocketFrame[]}
   */
  push(chunk) {
    this._buf = Buffer.concat([this._buf, chunk]);
    /** @type {AudioSocketFrame[]} */
    const out = [];

    while (this._buf.length >= 3) {
      const type = this._buf.readUInt8(0);
      const len = this._buf.readUInt16BE(1);
      if (this._buf.length < 3 + len) {
        break;
      }
      const payload = Buffer.from(this._buf.subarray(3, 3 + len));
      this._buf = Buffer.from(this._buf.subarray(3 + len));
      out.push({ type, payload });
    }
    return out;
  }
}

/**
 * @param {number} type
 * @param {Buffer} payload
 */
export function encodeFrame(type, payload) {
  const buf = Buffer.allocUnsafe(3 + payload.length);
  buf.writeUInt8(type, 0);
  buf.writeUInt16BE(payload.length, 1);
  payload.copy(buf, 3);
  return buf;
}
