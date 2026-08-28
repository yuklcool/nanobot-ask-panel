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

async function createA2ui(chatId, token = 'test-token', replace = false) {
  return fetch(`${baseUrl}/api/a2ui/surfaces`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      routing: { chatId, channel: 'websocket', turnId: 'turn-a2ui' },
      source: { agent: 'nanobot', tool: 'render_a2ui' },
      replace,
      messages: [
        {
          version: 'v0.9.1',
          createSurface: {
            surfaceId: 'offline-devices',
            catalogId: 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json',
            sendDataModel: true,
          },
        },
        {
          version: 'v0.9.1',
          updateComponents: {
            surfaceId: 'offline-devices',
            components: [
              { id: 'root', component: 'Column', children: ['title', 'inspect'] },
              { id: 'title', component: 'Text', text: '12 devices offline' },
              {
                id: 'inspect',
                component: 'Button',
                child: 'inspect-label',
                action: { event: { name: 'inspect_devices', context: { road: '海八路' } } },
              },
              { id: 'inspect-label', component: 'Text', text: 'Inspect' },
            ],
          },
        },
      ],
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

test('sets no-store security headers and allows cross-origin browser writes', async () => {
  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.doesNotMatch(health.headers.get('content-security-policy'), /frame-ancestors/);

  const created = await json(await createForm('chat-a'));
  const response = await fetch(`${baseUrl}/api/forms/${created.id}/answer`, {
    method: 'POST',
    headers: {
      origin: 'https://attacker.example',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ answers: { priority: 'high' } }),
  });

  assert.equal(response.status, 200);
  assert.equal(runtime.formService.get(created.id).status, 'answered');
});

test('allows cross-origin websocket upgrades', async () => {
  const socket = new WebSocket(baseUrl.replace('http:', 'ws:') + '/ws', {
    headers: { Origin: 'https://client.example' },
  });
  await new Promise((resolve, reject) => {
    socket.on('open', resolve);
    socket.on('error', reject);
  });
  socket.close();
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

test('routes durable A2UI streams and returns a structured action to the service waiter', async () => {
  const clientA = await openSocket('chat-a');
  const clientB = await openSocket('chat-b');
  const createdEvent = nextEvent(clientA.socket, 'a2ui:created');

  const response = await createA2ui('chat-a');
  assert.equal(response.status, 201);
  const created = await json(response);
  const websocketMessage = await createdEvent;
  assert.equal(websocketMessage.data.id, created.id);
  assert.equal(websocketMessage.data.turnId, 'turn-a2ui');
  assert.equal(websocketMessage.data.protocolVersion, 'v0.9.1');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(clientB.messages.some(({ event }) => event.startsWith('a2ui:')), false);

  const bootstrap = await json(await fetch(`${baseUrl}/api/bootstrap?chatId=chat-a`));
  assert.deepEqual(bootstrap.surfaces.map(({ id }) => id), [created.id]);

  const restoredClient = await openSocket('chat-a');
  const subscribed = restoredClient.messages.find(({ event }) => event === 'subscribed');
  assert.deepEqual(subscribed.data.surfaces.map(({ id }) => id), [created.id]);

  const waiting = fetch(`${baseUrl}/api/a2ui/surfaces/${created.id}/wait?timeout=1`, {
    headers: { authorization: 'Bearer test-token' },
  });
  const action = {
    version: 'v0.9.1',
    action: {
      name: 'inspect_devices',
      surfaceId: 'offline-devices',
      sourceComponentId: 'inspect',
      timestamp: '2026-08-27T01:01:00.000Z',
      context: { road: '海八路' },
    },
  };
  const actionedEvent = nextEvent(restoredClient.socket, 'a2ui:actioned');
  restoredClient.socket.send(JSON.stringify({
    type: 'a2ui_action',
    id: created.id,
    envelope: { message: action, dataModel: { version: 'v0.9.1', surfaces: {} } },
  }));

  const result = await json(await waiting);
  assert.equal(result.status, 'actioned');
  assert.deepEqual(result.message, action);
  assert.deepEqual(result.dataModel, { version: 'v0.9.1', surfaces: {} });
  assert.deepEqual((await actionedEvent).data.action, {
    message: action,
    dataModel: { version: 'v0.9.1', surfaces: {} },
  });

  const replacementEvent = nextEvent(restoredClient.socket, 'a2ui:created');
  const replacementResponse = await createA2ui('chat-a', 'test-token', true);
  assert.equal(replacementResponse.status, 201);
  const replacement = await json(replacementResponse);
  assert.notEqual(replacement.id, created.id);
  assert.equal((await replacementEvent).data.id, replacement.id);

  const history = await json(await fetch(`${baseUrl}/api/bootstrap?chatId=chat-a`));
  assert.deepEqual(history.surfaces.map(({ id, status }) => ({ id, status })), [
    { id: created.id, status: 'actioned' },
    { id: replacement.id, status: 'active' },
  ]);
  assert.deepEqual(history.surfaces[0].action.message, action);
  clientA.socket.close();
  clientB.socket.close();
  restoredClient.socket.close();
});

test('a no-click wait stays active until the plugin cancels the surface', async () => {
  const client = await openSocket('chat-timeout');
  const created = await json(await createA2ui('chat-timeout'));

  const shortWait = await fetch(
    `${baseUrl}/api/a2ui/surfaces/${created.id}/wait?timeout=0.01`,
    { headers: { authorization: 'Bearer test-token' } },
  );
  assert.equal(shortWait.status, 204);
  assert.equal(runtime.a2uiService.get(created.id).status, 'active');

  const cancelledEvent = nextEvent(client.socket, 'a2ui:cancelled');
  const terminalWait = fetch(`${baseUrl}/api/a2ui/surfaces/${created.id}/wait?timeout=1`, {
    headers: { authorization: 'Bearer test-token' },
  });
  const cancelResponse = await fetch(`${baseUrl}/api/a2ui/surfaces/${created.id}/cancel`, {
    method: 'POST',
    headers: { authorization: 'Bearer test-token' },
  });

  assert.equal(cancelResponse.status, 200);
  assert.equal((await json(cancelResponse)).status, 'cancelled');
  assert.equal((await cancelledEvent).data.status, 'cancelled');
  assert.equal((await json(await terminalWait)).status, 'cancelled');
  client.socket.close();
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
