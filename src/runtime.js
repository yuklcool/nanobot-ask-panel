import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { ConnectionRegistry } from './connection-registry.js';
import { createDatabase } from './db.js';
import { createApp } from './http.js';
import { createA2uiRouter } from './routes/a2ui.js';
import { createBootstrapRouter } from './routes/bootstrap.js';
import { createFormsRouter } from './routes/forms.js';
import { createQueueRouter } from './routes/queue.js';
import { A2uiService } from './services/a2ui-service.js';
import { A2uiWaitService } from './services/a2ui-wait-service.js';
import { FormService } from './services/form-service.js';
import { QueueService } from './services/queue-service.js';
import { WaitService } from './services/wait-service.js';
import { A2uiStore } from './store/a2ui-store.js';
import { FormStore } from './store/form-store.js';
import { QueueStore } from './store/queue-store.js';
import { attachWebSocketServer } from './websocket.js';

const projectDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function createRuntime(config, { logger = console } = {}) {
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const database = createDatabase(config.databasePath);
  const formStore = new FormStore(database);
  const a2uiStore = new A2uiStore(database);
  const queueStore = new QueueStore(database);
  const connections = new ConnectionRegistry();
  const waitService = new WaitService(formStore);
  const a2uiWaitService = new A2uiWaitService(a2uiStore);
  const formService = new FormService({
    formStore,
    waitService,
    connections,
    formTimeoutSeconds: config.formTimeoutSeconds,
    logger,
  });
  const queueService = new QueueService({ queueStore });
  const a2uiService = new A2uiService({
    store: a2uiStore,
    waitService: a2uiWaitService,
    connections,
    logger,
  });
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
  const a2uiRouter = createA2uiRouter({
    a2uiService,
    waitService: a2uiWaitService,
    serviceToken: config.serviceToken,
    waitTimeoutSeconds: config.waitTimeoutSeconds,
  });
  const bootstrapRouter = createBootstrapRouter({ formService, a2uiService });
  const queueRouter = createQueueRouter({ queueService, upload, serviceToken: config.serviceToken });
  const app = createApp({
    formsRouter,
    a2uiRouter,
    bootstrapRouter,
    queueRouter,
    publicDir: path.join(projectDir, 'public'),
    logger,
  });
  const server = http.createServer(app);
  const websocket = attachWebSocketServer(server, connections, { a2uiService, logger });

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
    a2uiService,
    queueService,
    connections,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(expiryTimer);
      waitService.close();
      a2uiWaitService.close();
      websocket.close();
      if (server.listening) {
        await new Promise((resolve) => server.close(resolve));
      }
      database.close();
    },
  };
}
