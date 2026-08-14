import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createDatabase } from '../src/db.js';
import { QueueService } from '../src/services/queue-service.js';
import { QueueStore } from '../src/store/queue-store.js';

let database;
let service;

beforeEach(() => {
  database = createDatabase(':memory:');
  let sequence = 0;
  service = new QueueService({
    queueStore: new QueueStore(database),
    now: () => new Date('2026-08-13T10:00:00.000Z'),
    idFactory: () => `queue-${++sequence}`,
  });
});

afterEach(() => database.close());

test('consumes queue items only for the requested chat and only once', () => {
  service.enqueue('chat-a', 'note a');
  service.enqueue('chat-b', 'note b');

  assert.deepEqual(service.consume('chat-a').map(({ text }) => text), ['note a']);
  assert.deepEqual(service.consume('chat-a'), []);
  assert.deepEqual(service.consume('chat-b').map(({ text }) => text), ['note b']);
});

test('stores file metadata without loading file contents into SQLite', () => {
  service.enqueue('chat-a', '', [{
    originalName: 'site.jpg',
    mimeType: 'image/jpeg',
    size: 42,
    diskPath: '/data/uploads/random-name',
  }]);

  const [item] = service.consume('chat-a');
  assert.equal(item.type, 'image');
  assert.equal('chatId' in item, false);
  assert.equal(item.diskPath, '/data/uploads/random-name');
  assert.equal(item.originalName, 'site.jpg');
});

test('rejects empty queue submissions', () => {
  assert.throws(() => service.enqueue('chat-a', '  ', []), /notes or files are required/);
});