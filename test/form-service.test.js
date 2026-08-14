import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ConnectionRegistry } from '../src/connection-registry.js';
import { createDatabase } from '../src/db.js';
import { FormService } from '../src/services/form-service.js';
import { WaitService } from '../src/services/wait-service.js';
import { FormStore } from '../src/store/form-store.js';

let database;
let store;
let waits;
let connections;
let service;

const logger = { info() {} };

function payload(chatId = 'chat-a') {
  return {
    routing: { chatId, channel: 'websocket', turnId: 'turn-1' },
    title: 'Inspection',
    fields: [
      { id: 'priority', label: 'Priority', type: 'select', options: ['high', 'normal'] },
      { id: 'voltage', label: 'Voltage', type: 'number', min: 0, max: 250 },
      { id: 'photo', label: 'Photo', type: 'file', accept: 'image/*,.pdf', required: false },
    ],
  };
}

beforeEach(() => {
  database = createDatabase(':memory:');
  store = new FormStore(database);
  waits = new WaitService(store);
  connections = new ConnectionRegistry();
  let sequence = 0;
  service = new FormService({
    formStore: store,
    waitService: waits,
    connections,
    formTimeoutSeconds: 1800,
    now: () => new Date('2026-08-13T10:00:00.000Z'),
    idFactory: () => `form-${++sequence}`,
    logger,
  });
});

afterEach(() => {
  waits.close();
  database.close();
});

test('routes form creation only to sockets subscribed to its chat', () => {
  const socketA = { readyState: 1, messages: [], send(value) { this.messages.push(value); } };
  const socketB = { readyState: 1, messages: [], send(value) { this.messages.push(value); } };
  connections.subscribe('chat-a', socketA);
  connections.subscribe('chat-b', socketB);

  service.create(payload('chat-a'));

  assert.equal(socketA.messages.length, 1);
  assert.equal(JSON.parse(socketA.messages[0]).event, 'form:created');
  assert.equal(socketB.messages.length, 0);
});

test('long poll waiter resumes with the structured answer', async () => {
  const form = service.create(payload());
  const waiting = waits.waitForForm(form.id, 500);

  service.answer(form.id, { priority: 'high', voltage: '218' });

  const answered = await waiting;
  assert.equal(answered.status, 'answered');
  assert.deepEqual(answered.answers, { priority: 'high', voltage: '218' });
});

test('long poll returns null on timeout and unknown forms immediately', async () => {
  const form = service.create(payload());

  assert.equal(await waits.waitForForm(form.id, 5), null);
  assert.equal(await waits.waitForForm('missing', 500), null);
});

test('rejects invalid fields and invalid answers before changing state', () => {
  assert.throws(
    () => service.create({ ...payload(), fields: [{ id: 'bad id', label: 'Bad', type: 'text' }] }),
    /must start with a letter/,
  );

  const form = service.create(payload());
  assert.throws(
    () => service.answer(form.id, { priority: 'urgent', voltage: '999' }),
    /must be one of its options/,
  );
  assert.equal(service.get(form.id).status, 'pending');
});

test('stores uploaded file metadata in answers', () => {
  const form = service.create(payload());
  const answered = service.answer(
    form.id,
    { priority: 'normal', voltage: 218 },
    [{
      id: 'file-1',
      fieldId: 'photo',
      originalName: 'site.jpg',
      mimeType: 'image/jpeg',
      size: 42,
      diskPath: '/tmp/file-1',
    }],
  );

  assert.deepEqual(answered.answers.photo, {
    fileId: 'file-1',
    originalName: 'site.jpg',
    mimeType: 'image/jpeg',
    size: 42,
    diskPath: '/tmp/file-1',
  });
});

test('omits blank optional scalar and multiselect answers', () => {
  const form = service.create({
    ...payload(),
    fields: [
      { id: 'choice', label: 'Choice', type: 'select', options: ['one'], required: false },
      { id: 'amount', label: 'Amount', type: 'number', min: 10, required: false },
      { id: 'day', label: 'Day', type: 'date', required: false },
      { id: 'tags', label: 'Tags', type: 'multiselect', options: ['one'], required: false },
    ],
  });

  const answered = service.answer(form.id, {
    choice: '',
    amount: '',
    day: '',
    tags: [],
  });

  assert.deepEqual(answered.answers, {});
});

test('rejects an uploaded file that does not match the field accept filter', () => {
  const form = service.create(payload());

  assert.throws(
    () => service.answer(
      form.id,
      { priority: 'normal', voltage: 218 },
      [{
        id: 'file-1',
        fieldId: 'photo',
        originalName: 'payload.exe',
        mimeType: 'application/octet-stream',
        size: 42,
        diskPath: '/tmp/file-1',
      }],
    ),
    /does not match the accepted file type/,
  );
  assert.equal(service.get(form.id).status, 'pending');
});