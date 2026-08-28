import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS forms (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    sender_id TEXT,
    session_key TEXT,
    turn_id TEXT,
    channel TEXT,
    source_agent TEXT NOT NULL DEFAULT 'nanobot',
    source_tool TEXT NOT NULL DEFAULT 'ask_user_questions',
    title TEXT,
    fields_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'answered', 'cancelled', 'expired')),
    answers_json TEXT,
    cancel_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    answered_at TEXT,
    expires_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_forms_chat_status
    ON forms(chat_id, status, created_at);

  CREATE INDEX IF NOT EXISTS idx_forms_expires_at
    ON forms(status, expires_at);

  CREATE TABLE IF NOT EXISTS form_files (
    id TEXT PRIMARY KEY,
    form_id TEXT NOT NULL,
    field_id TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT,
    size INTEGER NOT NULL,
    disk_path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(form_id) REFERENCES forms(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_form_files_form
    ON form_files(form_id);

  CREATE TABLE IF NOT EXISTS panel_queue (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('text', 'image', 'file')),
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    consumed_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_panel_queue_chat_pending
    ON panel_queue(chat_id, consumed_at, created_at);

  CREATE TABLE IF NOT EXISTS a2ui_surfaces (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    surface_id TEXT NOT NULL,
    sender_id TEXT,
    session_key TEXT,
    turn_id TEXT,
    channel TEXT,
    source_agent TEXT NOT NULL DEFAULT 'nanobot',
    source_tool TEXT NOT NULL DEFAULT 'render_a2ui',
    protocol_version TEXT NOT NULL,
    messages_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active'
      CHECK (status IN ('active', 'actioned', 'cancelled', 'deleted')),
    action_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    action_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_a2ui_surfaces_chat_status
    ON a2ui_surfaces(chat_id, status, created_at);

  CREATE INDEX IF NOT EXISTS idx_a2ui_surfaces_chat_surface_created
    ON a2ui_surfaces(chat_id, surface_id, created_at DESC);
`;

function hasLegacyA2uiSurfaceUniqueConstraint(database) {
  return database.prepare("PRAGMA index_list('a2ui_surfaces')").all().some((index) => {
    if (!index.unique) return false;
    const columns = database
      .prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno')
      .all(index.name);
    return columns.length === 2
      && columns[0].name === 'chat_id'
      && columns[1].name === 'surface_id';
  });
}

function migrateA2uiSurfaceHistory(database) {
  if (!hasLegacyA2uiSurfaceUniqueConstraint(database)) return;

  database.transaction(() => {
    database.exec(`
      DROP INDEX IF EXISTS idx_a2ui_surfaces_chat_status;
      DROP INDEX IF EXISTS idx_a2ui_surfaces_chat_surface_created;

      CREATE TABLE a2ui_surfaces_migrating (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        surface_id TEXT NOT NULL,
        sender_id TEXT,
        session_key TEXT,
        turn_id TEXT,
        channel TEXT,
        source_agent TEXT NOT NULL DEFAULT 'nanobot',
        source_tool TEXT NOT NULL DEFAULT 'render_a2ui',
        protocol_version TEXT NOT NULL,
        messages_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('active', 'actioned', 'cancelled', 'deleted')),
        action_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        action_at TEXT
      );

      INSERT INTO a2ui_surfaces_migrating (
        id, chat_id, surface_id, sender_id, session_key, turn_id, channel,
        source_agent, source_tool, protocol_version, messages_json, status,
        action_json, created_at, updated_at, action_at
      )
      SELECT
        id, chat_id, surface_id, sender_id, session_key, turn_id, channel,
        source_agent, source_tool, protocol_version, messages_json, status,
        action_json, created_at, updated_at, action_at
      FROM a2ui_surfaces;

      DROP TABLE a2ui_surfaces;
      ALTER TABLE a2ui_surfaces_migrating RENAME TO a2ui_surfaces;

      CREATE INDEX idx_a2ui_surfaces_chat_status
        ON a2ui_surfaces(chat_id, status, created_at);
      CREATE INDEX idx_a2ui_surfaces_chat_surface_created
        ON a2ui_surfaces(chat_id, surface_id, created_at DESC);
    `);
  })();
}

export function createDatabase(databasePath) {
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const database = new Database(databasePath);
  database.pragma('journal_mode = WAL');
  database.pragma('foreign_keys = ON');
  database.pragma('busy_timeout = 5000');
  database.exec(SCHEMA);
  migrateA2uiSurfaceHistory(database);
  return database;
}
