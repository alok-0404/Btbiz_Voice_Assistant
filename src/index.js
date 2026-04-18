import http from 'node:http';
import { Server } from 'socket.io';
import { loadConfig } from './config.js';
import { createExpressApp } from './app.js';
import { createGeminiClient } from './services/gemini.js';
import { CallContextStore } from './context/callContext.js';
import { setupSocket } from './socket/setupSocket.js';
import { createAudioSocketServer } from './audiosocket/server.js';
import { log } from './logger.js';

function shutdown(server, io, audioServer) {
  return new Promise((resolve) => {
    const done = () => {
      io.close(() => {
        server.close(() => resolve());
      });
    };
    if (audioServer) {
      audioServer.close(() => done());
    } else {
      done();
    }
  });
}

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    log.error('Configuration error', err);
    process.exit(1);
    return;
  }

  const app = createExpressApp(config);
  const server = http.createServer(app);

  const io = new Server(server, {
    cors: {
      origin: config.corsOrigin,
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
  });

  const geminiClient = createGeminiClient(config.geminiApiKey);
  const contextStore = new CallContextStore();

  setupSocket(io, geminiClient, contextStore);

  /** @type {import('node:net').Server | null} */
  let audioServer = null;
  if (config.audiosocketPort != null) {
    audioServer = createAudioSocketServer({
      port: config.audiosocketPort,
      genai: geminiClient,
      bridgeConfig: {
        geminiLiveModel: config.geminiLiveModel,
        asteriskPcmHz: config.asteriskPcmHz,
        geminiInputHz: config.geminiInputHz,
        geminiOutputHz: config.geminiOutputHz,
      },
      onListenError: (err) => {
        log.error('AudioSocket server listen error', err);
        process.exit(1);
      },
    });
    log.info(`AudioSocket (Gemini Live bridge) listening on port ${config.audiosocketPort}`);
  }

  server.listen(config.port, () => {
    log.info(`HTTP + Socket.IO listening on port ${config.port}`);
  });

  const stop = async () => {
    log.info('Shutting down...');
    await shutdown(server, io, audioServer);
    process.exit(0);
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  process.on('unhandledRejection', (reason) => {
    log.error('Unhandled rejection', reason);
  });
}

main();
