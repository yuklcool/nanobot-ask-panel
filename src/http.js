import express from 'express';
import { ServiceError } from './services/service-error.js';

export function createApp({
  formsRouter,
  a2uiRouter,
  bootstrapRouter,
  queueRouter,
  publicDir,
  logger = console,
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; form-action 'self'",
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (req, res) => {
    res.json({ ok: true });
  });
  app.use('/api/forms', formsRouter);
  app.use('/api/a2ui', a2uiRouter);
  app.use('/api/bootstrap', bootstrapRouter);
  app.use('/api/queue', queueRouter);
  app.use(express.static(publicDir, { index: 'index.html' }));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'API endpoint not found' } });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    if (error instanceof ServiceError) {
      return res.status(error.status).json({
        error: { code: error.code, message: error.message },
      });
    }
    if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
      return res.status(400).json({
        error: { code: 'invalid_json', message: 'request body contains invalid JSON' },
      });
    }
    if (error?.name === 'MulterError') {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({
        error: { code: 'upload_error', message: error.message },
      });
    }

    logger.error('[ask-panel] request failed:', error);
    return res.status(500).json({
      error: { code: 'internal_error', message: 'internal server error' },
    });
  });

  return app;
}
