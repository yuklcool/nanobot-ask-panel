import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import Database from 'better-sqlite3';
import { createDatabase } from '../src/db.js';

const directories = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => (
    fs.rm(directory, { recursive: true, force: true })
  )));
});

test('migrates the legacy A2UI surface uniqueness constraint without losing data', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ask-panel-db-test-'));
  directories.push(directory);
  const databasePath = path.join(directory, 'ask-panel.db');
  const legacy = new Database(databasePath);
  legacy.exec(`
    CREATE TABLE a2ui_surfaces (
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
      action_at TEXT,
      UNIQUE(chat_id, surface_id)
    );
    INSERT INTO a2ui_surfaces (
      id, chat_id, surface_id, protocol_version, messages_json, status,
      action_json, created_at, updated_at, action_at
    ) VALUES (
      'a2ui-legacy', 'chat-a', 'alarm-card', 'v0.9.1', '[]', 'actioned',
      '{"message":{"action":{"name":"inspect"}}}',
      '2026-08-27T01:00:00.000Z', '2026-08-27T01:01:00.000Z',
      '2026-08-27T01:01:00.000Z'
    );
  `);
  legacy.close();

  const database = createDatabase(databasePath);
  database.prepare(`
    INSERT INTO a2ui_surfaces (
      id, chat_id, surface_id, protocol_version, messages_json, status,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'a2ui-new',
    'chat-a',
    'alarm-card',
    'v0.9.1',
    '[]',
    'active',
    '2026-08-27T01:02:00.000Z',
    '2026-08-27T01:02:00.000Z',
  );

  const rows = database.prepare(`
    SELECT id, status, action_json FROM a2ui_surfaces
    WHERE chat_id = ? AND surface_id = ? ORDER BY created_at ASC
  `).all('chat-a', 'alarm-card');
  database.close();

  assert.deepEqual(rows, [
    {
      id: 'a2ui-legacy',
      status: 'actioned',
      action_json: '{"message":{"action":{"name":"inspect"}}}',
    },
    { id: 'a2ui-new', status: 'active', action_json: null },
  ]);
});
