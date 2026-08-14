import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import WebSocket from 'ws';
import { createRuntime } from '../src/runtime.js';

let directory;
let runtime;
let baseUrl;
let runtimeConfig;

const logger = { info() {}, warn() {}, error() {} };

async function json(response) {
  return response.json();
}

async function createForm(chatId, token = 'test-token') {
  return fetch(`${baseUrl}/api/forms`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      routing: { chatId, channel: 'websocket', turnId: 'turn-1' },
      title: 'Inspection',
      fields: [{ id: 'priority', label: 'Priority', type: 'select', options: ['high', 'normal'] }],
    }),
  });
}

function openSocket(chatId) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(baseUrl.replace('http:', 'ws:') + '/ws');
    const messages = [];
    socket.on('error', reject);
    socket.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      messages.push(message);
      if (message.event === 'connected') {
        socket.send(JSON.stringify({ type: 'subscribe', chatId }));
      }
      if (message.event === 'subscribed') resolve({ socket, messages });
    });
  });
}

function nextEvent(socket, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), 500);
    const listener = (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.event !== event) return;
      clearTimeout(timer);
      socket.off('message', listener);
      resolve(message);
    };
    socket.on('message', listener);
  });
}

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ask-panel-test-'));
  runtimeConfig = {
    databasePath: path.join(directory, 'ask-panel.db'),
    uploadDir: path.join(directory, 'uploads'),
    formTimeoutSeconds: 1800,
    waitTimeoutSeconds: 1,
    expiryScanSeconds: 60,
    maxUploadBytes: 1024 * 1024,
    serviceToken: 'test-token',
  };
  runtime = createRuntime(runtimeConfig, { logger });
  await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
  const { port } = runtime.server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await runtime.close();
  await fs.rm(directory, { recursive: true, force: true });
});

test('protects service endpoints with the configured bearer token', async () => {
  const response = await createForm('chat-a', 'wrong');
  assert.equal(response.status, 401);
  assert.equal((await json(response)).error.code, 'unauthorized');
});

test('sets no-store security headers and rejects cross-origin browser writes', async () => {
  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.match(health.headers.get('content-security-policy'), /frame-ancestors 'self'/);

  const created = await json(await createForm('chat-a'));
  const response = await fetch(`${baseUrl}/api/forms/${created.id}/answer`, {
    method: 'POST',
    headers: {
      origin: 'https://attacker.example',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ answers: { priority: 'high' } }),
  });

  assert.equal(response.status, 403);
  assert.equal((await json(response)).error.code, 'origin_not_allowed');
  assert.equal(runtime.formService.get(created.id).status, 'pending');
});

test('rejects cross-origin websocket upgrades', async () => {
  const status = await new Promise((resolve, reject) => {
    const socket = new WebSocket(baseUrl.replace('http:', 'ws:') + '/ws', {
      headers: { Origin: 'https://attacker.example' },
    });
    socket.on('unexpected-response', (request, response) => {
      response.resume();
      resolve(response.statusCode);
    });
    socket.on('open', () => reject(new Error('cross-origin websocket unexpectedly opened')));
    socket.on('error', () => {});
  });

  assert.equal(status, 403);
});

test('routes websocket events by chatId and restores pending forms via bootstrap', async () => {
  const clientA = await openSocket('chat-a');
  const clientB = await openSocket('chat-b');
  const eventA = nextEvent(clientA.socket, 'form:created');

  const response = await createForm('chat-a');
  assert.equal(response.status, 201);
  const created = await json(response);
  const message = await eventA;

  assert.equal(message.data.id, created.id);
  assert.equal(message.data.chatId, 'chat-a');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(clientB.messages.some(({ event }) => event === 'form:created'), false);

  const bootstrapA = await json(await fetch(`${baseUrl}/api/bootstrap?chatId=chat-a`));
  const bootstrapB = await json(await fetch(`${baseUrl}/api/bootstrap?chatId=chat-b`));
  assert.deepEqual(bootstrapA.pending.map(({ id }) => id), [created.id]);
  assert.deepEqual(bootstrapB.pending, []);
  clientA.socket.close();
  clientB.socket.close();
});

test('answers a form and resumes an authenticated long poll', async () => {
  const created = await json(await createForm('chat-a'));
  const wait = fetch(`${baseUrl}/api/forms/${created.id}/wait?timeout=1`, {
    headers: { authorization: 'Bearer test-token' },
  });

  const answer = await fetch(`${baseUrl}/api/forms/${created.id}/answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ answers: { priority: 'high' } }),
  });
  assert.equal(answer.status, 200);

  const result = await json(await wait);
  assert.deepEqual(result, {
    id: created.id,
    status: 'answered',
    answers: { priority: 'high' },
  });

  const duplicate = await fetch(`${baseUrl}/api/forms/${created.id}/answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ answers: { priority: 'normal' } }),
  });
  assert.equal(duplicate.status, 409);
});

test('keeps panel queue consumption isolated by chatId', async () => {
  const sendA = new FormData();
  sendA.set('chatId', 'chat-a');
  sendA.set('notes', 'from a');
  assert.equal((await fetch(`${baseUrl}/api/queue`, { method: 'POST', body: sendA })).status, 201);

  const sendB = new FormData();
  sendB.set('chatId', 'chat-b');
  sendB.set('notes', 'from b');
  assert.equal((await fetch(`${baseUrl}/api/queue`, { method: 'POST', body: sendB })).status, 201);

  const consume = (chatId) => fetch(`${baseUrl}/api/queue/consume`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer test-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ chatId }),
  }).then(json);

  assert.deepEqual((await consume('chat-a')).items.map(({ text }) => text), ['from a']);
  assert.deepEqual((await consume('chat-b')).items.map(({ text }) => text), ['from b']);
});

test('restores pending forms, terminal results, and queue items after a full restart', async () => {
  const created = await json(await createForm('chat-a'));
  const queued = new FormData();
  queued.set('chatId', 'chat-a');
  queued.set('notes', 'survives restart');
  assert.equal((await fetch(`${baseUrl}/api/queue`, { method: 'POST', body: queued })).status, 201);

  await runtime.close();
  runtime = createRuntime(runtimeConfig, { logger });
  await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${runtime.server.address().port}`;

  const bootstrap = await json(await fetch(`${baseUrl}/api/bootstrap?chatId=chat-a`));
  assert.deepEqual(bootstrap.pending.map(({ id }) => id), [created.id]);

  const answer = await fetch(`${baseUrl}/api/forms/${created.id}/answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ answers: { priority: 'normal' } }),
  });
  assert.equal(answer.status, 200);

  await runtime.close();
  runtime = createRuntime(runtimeConfig, { logger });
  await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${runtime.server.address().port}`;

  const terminal = await json(await fetch(`${baseUrl}/api/forms/${created.id}/wait`, {
    headers: { authorization: 'Bearer test-token' },
  }));
  assert.deepEqual(terminal, {
    id: created.id,
    status: 'answered',
    answers: { priority: 'normal' },
  });

  const consumed = await json(await fetch(`${baseUrl}/api/queue/consume`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer test-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ chatId: 'chat-a' }),
  }));
  assert.deepEqual(consumed.items.map(({ text }) => text), ['survives restart']);
});