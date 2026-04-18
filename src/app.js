import express from 'express';
import cors from 'cors';

/**
 * @param {{ corsOrigin: boolean | string[] }} config
 */
export function createExpressApp(config) {
  const app = express();

  app.use(
    cors({
      origin: config.corsOrigin,
      credentials: true,
    }),
  );

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.get('/', (_req, res) => {
    res.status(200).json({
      service: 'voice-gemini-bridge',
      websocket: 'Connect with Socket.IO client',
    });
  });

  return app;
}
