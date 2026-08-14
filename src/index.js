#!/usr/bin/env node
import { config } from './config.js';
import { createRuntime } from './runtime.js';

async function main() {
  const runtime = createRuntime(config);

  await new Promise((resolve, reject) => {
    runtime.server.once('error', reject);
    runtime.server.listen(config.port, config.host, () => {
      runtime.server.off('error', reject);
      console.log(`[ask-panel] listening on http://${config.host}:${config.port}`);
      if (!config.serviceToken) {
        console.warn('[ask-panel] ASK_PANEL_SERVICE_TOKEN is empty; service APIs are unauthenticated');
      }
      resolve();
    });
  });

  const shutdown = async (signal) => {
    console.log(`[ask-panel] received ${signal}; shutting down`);
    await runtime.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[ask-panel] fatal:', error);
  process.exit(1);
});
