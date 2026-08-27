import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createDatabase } from '../src/db.js';
import { A2uiStore } from '../src/store/a2ui-store.js';

let database;
let store;

function surface(overrides = {}) {
  return {
    id: overrides.id || 'a2ui-1',
    surfaceId: overrides.surfaceId || 'alarm-card',
    routing: {
      chatId: overrides.chatId || 'chat-a',
      senderId: 'user-1',
      sessionKey: 'websocket:chat-a',
      turnId: 'turn-1',
      channel: 'websocket',
    },
    source: { agent: 'nanobot', tool: 'render_a2ui' },
    protocolVersion: 'v0.9.1',
    messages: overrides.messages || [{ version: 'v0.9.1', createSurface: {
      surfaceId: overrides.surfaceId || 'alarm-card',
      catalogId: 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json',
    } }],
    status: overrides.status || 'active',
    createdAt: overrides.createdAt || '2026-08-27T01:00:00.000Z',
  };
}

beforeEach(() => {
  database = createDatabase(':memory:');
  store = new A2uiStore(database);
});

afterEach(() => database.close());

test('upserts a chat-scoped A2UI stream and preserves private routing metadata', () => {
  const created = store.upsert(surface()).surface;
  const updated = store.upsert(surface({
    id: 'ignored-on-update',
    messages: [{ version: 'v0.9.1', updateDataModel: {
      surfaceId: 'alarm-card', path: '/alarm/count', value: 12,
    } }],
    createdAt: '2026-08-27T01:01:00.000Z',
  })).surface;

  assert.equal(created.routing.turnId, 'turn-1');
  assert.equal(updated.id, created.id);
  assert.equal(updated.messages.length, 2);
  assert.equal(updated.messages[1].updateDataModel.value, 12);
  assert.deepEqual(store.listVisibleByChat('chat-b'), []);
});

test('records exactly one action until the surface is updated again', () => {
  store.upsert(surface());
  const actioned = store.recordAction('a2ui-1', {
    message: { version: 'v0.9.1', action: { name: 'inspect', context: {} } },
  });

  assert.equal(actioned.status, 'actioned');
  assert.equal(store.recordAction('a2ui-1', { message: {} }), null);

  const reopened = store.upsert(surface({
    messages: [{ version: 'v0.9.1', updateDataModel: {
      surfaceId: 'alarm-card', path: '/alarm/count', value: 13,
    } }],
    createdAt: '2026-08-27T01:02:00.000Z',
  })).surface;
  assert.equal(reopened.status, 'active');
  assert.equal(reopened.action, null);
});

test('replaces a deleted stream only when explicitly requested by the service layer', () => {
  store.upsert(surface({ status: 'deleted' }));
  const replaced = store.upsert(surface({
    messages: [{ version: 'v0.9.1', createSurface: {
      surfaceId: 'alarm-card',
      catalogId: 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json',
    } }],
    createdAt: '2026-08-27T01:03:00.000Z',
  }), true).surface;

  assert.equal(replaced.status, 'active');
  assert.equal(replaced.messages.length, 1);
});
