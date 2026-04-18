import net from 'node:net';
import { LiveVoiceBridge } from '../pipeline/liveVoiceBridge.js';

/**
 * TCP server that speaks Asterisk AudioSocket and bridges each call to Gemini Live.
 *
 * @param {{
 *   port: number,
 *   genai: import('@google/genai').GoogleGenAI,
 *   bridgeConfig: {
 *     geminiLiveModel: string,
 *     asteriskPcmHz: number,
 *     geminiInputHz: number,
 *     geminiOutputHz: number,
 *   },
 *   onListenError?: (err: NodeJS.ErrnoException) => void,
 * }} opts
 */
export function createAudioSocketServer(opts) {
  const { port, genai, bridgeConfig, onListenError } = opts;

  const server = net.createServer((socket) => {
    const bridge = new LiveVoiceBridge(socket, genai, bridgeConfig);
    bridge.start();
  });

  server.on('error', (err) => {
    if (onListenError) {
      onListenError(err);
    } else {
      throw err;
    }
  });

  server.listen(port);
  return server;
}
