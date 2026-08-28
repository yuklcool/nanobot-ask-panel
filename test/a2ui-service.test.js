import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createDatabase } from '../src/db.js';
import { A2uiService } from '../src/services/a2ui-service.js';
import { A2uiWaitService } from '../src/services/a2ui-wait-service.js';
import { A2uiStore } from '../src/store/a2ui-store.js';

let database;
let store;
let waitService;
let service;
let events;

const CATALOG = 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json';

function messages(surfaceId = 'alarm-card') {
  return [
    { version: 'v0.9.1', createSurface: { surfaceId, catalogId: CATALOG, sendDataModel: true } },
    { version: 'v0.9.1', updateComponents: { surfaceId, components: [
      { id: 'root', component: 'Column', children: ['summary', 'inspect'] },
      { id: 'summary', component: 'Text', text: '12 devices offline' },
      { id: 'inspect', component: 'Button', child: 'inspect-label', action: {
        event: { name: 'inspect_devices', context: { road: '海八路' } },
      } },
      { id: 'inspect-label', component: 'Text', text: 'Inspect' },
    ] } },
  ];
}

function payload(overrides = {}) {
  return {
    routing: { chatId: overrides.chatId || 'chat-a', turnId: 'turn-a', channel: 'websocket' },
    source: { agent: 'nanobot', tool: 'render_a2ui' },
    messages: overrides.messages || messages(),
    replace: overrides.replace || false,
  };
}

beforeEach(() => {
  database = createDatabase(':memory:');
  store = new A2uiStore(database);
  waitService = new A2uiWaitService(store);
  events = [];
  service = new A2uiService({
    store,
    waitService,
    connections: { sendToChat(chatId, event) { events.push({ chatId, event }); return 1; } },
    now: () => new Date('2026-08-27T01:00:00.000Z'),
    logger: { info() {} },
  });
});

afterEach(() => {
  waitService.close();
  database.close();
});

test('publishes a trusted A2UI v0.9.1 surface to only its routed chat', () => {
  const surface = service.publish(payload());

  assert.equal(surface.surfaceId, 'alarm-card');
  assert.equal(surface.routing.turnId, 'turn-a');
  assert.equal(events[0].chatId, 'chat-a');
  assert.equal(events[0].event.event, 'a2ui:created');
  assert.equal(events[0].event.data.messages.length, 2);
  assert.equal(events[0].event.data.action, null);
  assert.equal('routing' in events[0].event.data, false);
});

test('rejects mixed surface ids, unknown components, and duplicate create messages', () => {
  assert.throws(
    () => service.publish(payload({ messages: [
      messages('surface-a')[0],
      { ...messages('surface-b')[1] },
    ] })),
    /same surfaceId/,
  );
  const invalid = messages();
  invalid[1].updateComponents.components[0].component = 'RawHtml';
  assert.throws(() => service.publish(payload({ messages: invalid })), /unsupported basic component/);
  assert.throws(() => service.publish(payload({ messages: [{
    version: 'v0.9.1', updateDataModel: { surfaceId: 'alarm-card' },
  }] })), /value is required/);

  service.publish(payload());
  assert.throws(() => service.publish(payload()), /append updates cannot contain createSurface/);
});

test('rejects invalid Button shorthand before persistence or broadcast', () => {
  const invalid = messages();
  invalid[1].updateComponents.components[2] = {
    id: 'inspect',
    component: 'Button',
    text: 'Inspect',
    action: { name: 'inspect_devices' },
  };

  assert.throws(
    () => service.publish(payload({ messages: invalid })),
    /reference a separate Text child/,
  );
  assert.equal(store.getBySurface('chat-a', 'alarm-card'), null);
  assert.deepEqual(events, []);

  const flatAction = messages();
  flatAction[1].updateComponents.components[2].action = { name: 'inspect_devices' };
  assert.throws(
    () => service.publish(payload({ messages: flatAction })),
    /exactly one of event or functionCall/,
  );
  assert.equal(store.getBySurface('chat-a', 'alarm-card'), null);
  assert.deepEqual(events, []);
});

test('waits for one protocol action and validates its surface binding', async () => {
  const surface = service.publish(payload());
  const waiting = waitService.waitForSurface(surface.id, 500);
  const actionEnvelope = {
    message: {
      version: 'v0.9.1',
      action: {
        name: 'inspect_devices',
        surfaceId: 'alarm-card',
        sourceComponentId: 'inspect',
        timestamp: '2026-08-27T01:01:00.000Z',
        context: { road: '海八路' },
      },
    },
    dataModel: { version: 'v0.9.1', surfaces: { 'alarm-card': { selected: true } } },
  };
  service.action(surface.id, actionEnvelope);
  const completed = await waiting;

  assert.equal(completed.status, 'actioned');
  assert.equal(completed.action.message.action.name, 'inspect_devices');
  assert.deepEqual(completed.action.dataModel.surfaces['alarm-card'], { selected: true });
  assert.deepEqual(events.at(-1).event.data.action, actionEnvelope);
  assert.throws(() => service.action(surface.id, actionEnvelope), /already actioned/);

  const wrong = service.publish(payload({
    messages: [{ version: 'v0.9.1', updateDataModel: {
      surfaceId: 'alarm-card', path: '/selected', value: false,
    } }],
  }));
  actionEnvelope.message.action.surfaceId = 'other-surface';
  assert.throws(() => service.action(wrong.id, actionEnvelope), /does not match the record/);
});

test('publishes a replacement as a new interaction and retains the actioned history', () => {
  const first = service.publish(payload());
  service.action(first.id, {
    message: {
      version: 'v0.9.1',
      action: {
        name: 'inspect_devices',
        surfaceId: 'alarm-card',
        sourceComponentId: 'inspect',
        timestamp: '2026-08-27T01:01:00.000Z',
        context: { road: '海八路' },
      },
    },
  });

  const second = service.publish(payload({ replace: true }));
  const visible = service.listVisible('chat-a');

  assert.notEqual(second.id, first.id);
  assert.equal(events.at(-1).event.event, 'a2ui:created');
  assert.equal(events.at(-1).event.data.id, second.id);
  assert.deepEqual(visible.map(({ id, status }) => ({ id, status })), [
    { id: first.id, status: 'actioned' },
    { id: second.id, status: 'active' },
  ]);
  assert.equal(service.get(first.id).action.message.action.name, 'inspect_devices');
});
