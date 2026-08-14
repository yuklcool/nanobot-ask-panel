import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createDatabase } from '../src/db.js';
import { FormStore } from '../src/store/form-store.js';

let database;
let store;

function form(overrides = {}) {
  return {
    id: overrides.id || 'form-1',
    routing: {
      chatId: overrides.chatId || 'chat-a',
      senderId: 'user-1',
      sessionKey: 'websocket:chat-a',
      turnId: 'turn-1',
      channel: 'websocket',
    },
    source: { agent: 'nanobot', tool: 'ask_user_questions' },
    title: 'Inspection',
    fields: [{ id: 'water', label: 'Water?', type: 'select', options: ['yes', 'no'] }],
    createdAt: '2026-08-13T10:00:00.000Z',
    expiresAt: overrides.expiresAt || '2026-08-13T10:30:00.000Z',
  };
}

beforeEach(() => {
  database = createDatabase(':memory:');
  store = new FormStore(database);
});

afterEach(() => database.close());

test('creates and reads a pending form without losing routing metadata', () => {
  const created = store.create(form());

  assert.equal(created.status, 'pending');
  assert.equal(created.routing.chatId, 'chat-a');
  assert.equal(created.routing.turnId, 'turn-1');
  assert.equal(created.fields[0].id, 'water');
  assert.equal(created.answers, null);
});

test('lists forms only for the requested chat and status', () => {
  store.create(form());
  store.create(form({ id: 'form-2', chatId: 'chat-b' }));

  assert.deepEqual(store.listByChat('chat-a', 'pending').map(({ id }) => id), ['form-1']);
  assert.deepEqual(store.listByChat('chat-b', 'pending').map(({ id }) => id), ['form-2']);
});

test('allows exactly one pending to answered transition', () => {
  store.create(form());

  const answered = store.answer('form-1', { water: 'no' });
  const duplicate = store.answer('form-1', { water: 'yes' });

  assert.equal(answered.status, 'answered');
  assert.deepEqual(answered.answers, { water: 'no' });
  assert.equal(answered.answeredAt, answered.updatedAt);
  assert.equal(duplicate, null);
  assert.deepEqual(store.get('form-1').answers, { water: 'no' });
});

test('cancelled forms are terminal and cannot be answered', () => {
  store.create(form());

  const cancelled = store.cancel('form-1', 'user_cancelled');

  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.reason, 'user_cancelled');
  assert.equal(store.answer('form-1', { water: 'no' }), null);
});

test('expires only due pending forms', () => {
  store.create(form({ id: 'due', expiresAt: '2026-08-13T10:01:00.000Z' }));
  store.create(form({ id: 'later', expiresAt: '2026-08-13T11:00:00.000Z' }));

  const expired = store.expireDue('2026-08-13T10:02:00.000Z');

  assert.deepEqual(expired.map(({ id }) => id), ['due']);
  assert.equal(store.get('due').status, 'expired');
  assert.equal(store.get('later').status, 'pending');
});