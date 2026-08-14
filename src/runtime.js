import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { ConnectionRegistry } from './connection-registry.js';
import { createDatabase } from './db.js';
import { createApp } from './http.js';
import { createBootstrapRouter } from './routes/bootstrap.js';
import { createFormsRouter } from './routes/forms.js';
import { createQueueRouter } from './routes/queue.js';
import { FormService } from './services/form-service.js';
import { QueueService } from './services/queue-service.js';
import { WaitService } from './services/wait-service.js';
import { FormStore } from './store/form-store.js';
import { QueueStore } from './store/queue-store.js';
import { attachWebSocketServer } from './websocket.js';

const projectDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function createRuntime(config, { logger = console } = {}) {
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const database = createDatabase(config.databasePath);
  const formStore = new FormStore(database);
  const queueStore = new QueueStore(database);
  const connections = new ConnectionRegistry();
  const waitService = new WaitService(formStore);
  const formService = new FormService({
    formStore,
    waitService,
    connections,
    formTimeoutSeconds: config.formTimeoutSeconds,
    logger,
  });
  const queueService = new QueueService({ queueStore });
  const upload = multer({
    dest: config.uploadDir,
    limits: {
      fileSize: config.maxUploadBytes,
      files: 100,
      fields: 200,
    },
  });

  const formsRouter = createFormsRouter({
    formService,
    waitService,
    upload,
    serviceToken: config.serviceToken,
    waitTimeoutSeconds: config.waitTimeoutSeconds,
  });
  const bootstrapRouter = createBootstrapRouter({ formService });
  const queueRouter = createQueueRouter({ queueService, upload, serviceToken: config.serviceToken });
  const app = createApp({
    formsRouter,
    bootstrapRouter,
    queueRouter,
    publicDir: path.join(projectDir, 'public'),
    logger,
  });
  const server = http.createServer(app);
  const websocket = attachWebSocketServer(server, connections, { logger });

  formService.expireDue();
  const expiryTimer = setInterval(
    () => formService.expireDue(),
    config.expiryScanSeconds * 1000,
  );
  expiryTimer.unref();

  let closed = false;
  return {
    app,
    server,
    formService,
    queueService,
    connections,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(expiryTimer);
      waitService.close();
      websocket.close();
      if (server.listening) {
        await new Promise((resolve) => server.close(resolve));
      }
      database.close();
    },
  };
}