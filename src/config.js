import path from 'node:path';

function positiveInteger(value, fallback, name) {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export function loadConfig(env = process.env, cwd = process.cwd()) {
  const dataDir = path.resolve(cwd, env.ASK_PANEL_DATA_DIR || 'data');

  return {
    host: env.ASK_PANEL_HOST || '127.0.0.1',
    port: positiveInteger(env.ASK_PANEL_PORT, 13391, 'ASK_PANEL_PORT'),
    databasePath: path.resolve(cwd, env.ASK_PANEL_DB || path.join(dataDir, 'ask-panel.db')),
    uploadDir: path.resolve(cwd, env.ASK_PANEL_UPLOAD_DIR || path.join(dataDir, 'uploads')),
    formTimeoutSeconds: positiveInteger(
      env.ASK_PANEL_FORM_TIMEOUT,
      1800,
      'ASK_PANEL_FORM_TIMEOUT',
    ),
    waitTimeoutSeconds: positiveInteger(
      env.ASK_PANEL_WAIT_TIMEOUT,
      25,
      'ASK_PANEL_WAIT_TIMEOUT',
    ),
    expiryScanSeconds: positiveInteger(
      env.ASK_PANEL_EXPIRY_SCAN_INTERVAL,
      30,
      'ASK_PANEL_EXPIRY_SCAN_INTERVAL',
    ),
    maxUploadBytes: positiveInteger(
      env.ASK_PANEL_MAX_UPLOAD_BYTES,
      100 * 1024 * 1024,
      'ASK_PANEL_MAX_UPLOAD_BYTES',
    ),
    serviceToken: env.ASK_PANEL_SERVICE_TOKEN || '',
  };
}

export const config = loadConfig();