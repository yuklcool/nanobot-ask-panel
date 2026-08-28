import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  A2uiService,
  normalizeA2uiMessages,
} from '../src/services/a2ui-service.js';

const CATALOG = 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json';

function allBasicComponentMessages() {
  const components = [
    { id: 'root', component: 'Card', child: 'layout' },
    {
      id: 'layout',
      component: 'Column',
      children: [
        'text',
        'image',
        'icon',
        'video',
        'audio',
        'row',
        'list',
        'tabs',
        'modal',
        'divider',
        'button',
        'text-field',
        'checkbox',
        'choice',
        'slider',
        'date-time',
      ],
      justify: 'spaceBetween',
      align: 'stretch',
    },
    {
      id: 'text',
      component: 'Text',
      text: 'Device details',
      variant: 'h3',
      weight: 1,
      accessibility: { label: 'Device details' },
    },
    {
      id: 'image',
      component: 'Image',
      url: { path: '/imageUrl' },
      description: 'Device image',
      fit: 'contain',
    },
    { id: 'icon', component: 'Icon', name: 'info' },
    {
      id: 'video',
      component: 'Video',
      url: { call: 'deviceVideoUrl', args: {}, returnType: 'string' },
    },
    {
      id: 'audio',
      component: 'AudioPlayer',
      url: 'https://example.test/alarm.mp3',
      description: 'Alarm recording',
    },
    { id: 'row', component: 'Row', children: [], justify: 'center' },
    {
      id: 'list',
      component: 'List',
      children: [],
      direction: 'vertical',
      listStyle: 'unordered',
    },
    { id: 'tabs', component: 'Tabs', tabs: [{ title: 'Details', child: 'text' }] },
    { id: 'modal', component: 'Modal', trigger: 'button', content: 'text' },
    { id: 'divider', component: 'Divider', axis: 'horizontal' },
    {
      id: 'button',
      component: 'Button',
      child: 'button-label',
      variant: 'primary',
      action: { event: { name: 'confirm', context: { deviceId: '42' } } },
    },
    { id: 'button-label', component: 'Text', text: 'Confirm' },
    {
      id: 'text-field',
      component: 'TextField',
      label: 'Comment',
      value: { path: '/comment' },
      variant: 'longText',
      checks: [{ condition: { path: '/commentValid' }, message: 'Required' }],
      isValid: true,
      validationErrors: [],
    },
    {
      id: 'checkbox',
      component: 'CheckBox',
      label: 'Include history',
      value: { path: '/includeHistory' },
    },
    {
      id: 'choice',
      component: 'ChoicePicker',
      label: 'Priority',
      options: [
        { label: 'Normal', value: 'normal' },
        { label: 'Urgent', value: 'urgent' },
      ],
      value: ['normal'],
      variant: 'mutuallyExclusive',
      displayStyle: 'chips',
      filterable: true,
    },
    { id: 'slider', component: 'Slider', label: 'Limit', min: 0, max: 10, value: 5 },
    {
      id: 'date-time',
      component: 'DateTimeInput',
      label: 'Schedule',
      value: '',
      enableDate: true,
      enableTime: true,
    },
  ];
  return [
    {
      version: 'v0.9.1',
      createSurface: {
        surfaceId: 'all-basic-components',
        catalogId: CATALOG,
        sendDataModel: true,
      },
    },
    {
      version: 'v0.9.1',
      updateComponents: { surfaceId: 'all-basic-components', components },
    },
  ];
}

function componentById(messages, id) {
  return messages[1].updateComponents.components.find((component) => component.id === id);
}

test('accepts all 18 basic catalog component types', () => {
  const normalized = normalizeA2uiMessages(allBasicComponentMessages());
  const types = new Set(
    normalized.messages[1].updateComponents.components.map((component) => component.component),
  );

  assert.equal(types.size, 18);
  assert(types.has('AudioPlayer'));
  assert(types.has('DateTimeInput'));
  assert(types.has('Video'));
});

test('rejects every missing required basic component property', () => {
  const cases = [
    ['audio', 'url'],
    ['button', 'action'],
    ['root', 'child'],
    ['checkbox', 'label'],
    ['choice', 'options'],
    ['layout', 'children'],
    ['date-time', 'value'],
    ['icon', 'name'],
    ['image', 'url'],
    ['list', 'children'],
    ['modal', 'content'],
    ['row', 'children'],
    ['slider', 'max'],
    ['tabs', 'tabs'],
    ['text', 'text'],
    ['text-field', 'label'],
    ['video', 'url'],
  ];

  for (const [componentId, property] of cases) {
    const messages = allBasicComponentMessages();
    delete componentById(messages, componentId)[property];
    assert.throws(
      () => normalizeA2uiMessages(messages),
      /is required|must be an object|separate Text or Icon component|event.name or functionCall.call/,
      `${componentId}.${property}`,
    );
  }
});

test('rejects invalid enum values, value types, and unknown properties', () => {
  const invalidEnum = allBasicComponentMessages();
  componentById(invalidEnum, 'text').variant = 'headline';
  assert.throws(() => normalizeA2uiMessages(invalidEnum), /allowed values/);

  const invalidType = allBasicComponentMessages();
  componentById(invalidType, 'choice').filterable = 'yes';
  assert.throws(() => normalizeA2uiMessages(invalidType), /must be boolean/);

  const missingFunctionArgs = allBasicComponentMessages();
  delete componentById(missingFunctionArgs, 'video').url.args;
  assert.throws(() => normalizeA2uiMessages(missingFunctionArgs), /args is required/);

  const unknownProperty = allBasicComponentMessages();
  componentById(unknownProperty, 'text').color = 'red';
  assert.throws(() => normalizeA2uiMessages(unknownProperty), /unsupported key: color/);
});

test('rejects missing component references before persistence or broadcast', () => {
  const messages = allBasicComponentMessages();
  componentById(messages, 'root').child = 'missing-component';
  let persisted = false;
  const events = [];
  const service = new A2uiService({
    store: {
      getBySurface() { return null; },
      upsert() { persisted = true; throw new Error('must not persist'); },
    },
    waitService: {},
    connections: {
      sendToChat(chatId, event) { events.push({ chatId, event }); return 1; },
    },
    logger: { info() {} },
  });

  assert.throws(
    () => service.publish({
      routing: { chatId: 'chat-a' },
      messages,
      replace: false,
    }),
    /references missing component missing-component/,
  );
  assert.equal(persisted, false);
  assert.deepEqual(events, []);
});

test('rejects a Button child that is not Text or Icon', () => {
  const messages = allBasicComponentMessages();
  componentById(messages, 'button').child = 'divider';
  const service = new A2uiService({
    store: {
      getBySurface() { return null; },
      upsert() { throw new Error('must not persist'); },
    },
    waitService: {},
    connections: { sendToChat() { throw new Error('must not broadcast'); } },
    logger: { info() {} },
  });

  assert.throws(
    () => service.publish({ routing: { chatId: 'chat-a' }, messages }),
    /must reference a Text or Icon component/,
  );
});

test('rejects invalid references in append updates using the stored surface', () => {
  const existing = {
    id: 'a2ui-existing',
    surfaceId: 'all-basic-components',
    protocolVersion: 'v0.9.1',
    status: 'active',
    messages: allBasicComponentMessages(),
  };
  let persisted = false;
  const service = new A2uiService({
    store: {
      getBySurface() { return existing; },
      upsert() { persisted = true; throw new Error('must not persist'); },
    },
    waitService: {},
    connections: { sendToChat() { throw new Error('must not broadcast'); } },
    logger: { info() {} },
  });
  const messages = [{
    version: 'v0.9.1',
    updateComponents: {
      surfaceId: 'all-basic-components',
      components: [{ id: 'new-card', component: 'Card', child: 'missing-component' }],
    },
  }];

  assert.throws(
    () => service.publish({ routing: { chatId: 'chat-a' }, messages }),
    /references missing component missing-component/,
  );
  assert.equal(persisted, false);
});

test('allows deleting a stored legacy surface with invalid component references', () => {
  const existing = {
    id: 'a2ui-legacy',
    surfaceId: 'legacy-surface',
    protocolVersion: 'v0.9.1',
    status: 'active',
    messages: [{
      version: 'v0.9.1',
      updateComponents: {
        surfaceId: 'legacy-surface',
        components: [{
          id: 'legacy-button',
          component: 'Button',
          text: 'Legacy',
          action: { name: 'legacy_action' },
        }],
      },
    }],
  };
  let persisted = false;
  const service = new A2uiService({
    store: {
      getBySurface() { return existing; },
      upsert(record) {
        persisted = true;
        return { surface: record, created: false };
      },
    },
    waitService: {},
    connections: { sendToChat() { return 0; } },
    logger: { info() {} },
  });

  const surface = service.publish({
    routing: { chatId: 'chat-a' },
    messages: [{
      version: 'v0.9.1',
      deleteSurface: { surfaceId: 'legacy-surface' },
    }],
  });

  assert.equal(persisted, true);
  assert.equal(surface.status, 'deleted');
});

test('allows an append update to repair a stored missing reference', () => {
  const existing = {
    id: 'a2ui-repair',
    surfaceId: 'repair-surface',
    protocolVersion: 'v0.9.1',
    status: 'active',
    messages: [{
      version: 'v0.9.1',
      updateComponents: {
        surfaceId: 'repair-surface',
        components: [
          {
            id: 'repair-button',
            component: 'Button',
            child: 'missing-label',
            action: { event: { name: 'repair' } },
          },
          { id: 'real-label', component: 'Text', text: 'Repair' },
        ],
      },
    }],
  };
  let persisted = false;
  const service = new A2uiService({
    store: {
      getBySurface() { return existing; },
      upsert(record) {
        persisted = true;
        return { surface: record, created: false };
      },
    },
    waitService: {},
    connections: { sendToChat() { return 0; } },
    logger: { info() {} },
  });
  const messages = [{
    version: 'v0.9.1',
    updateComponents: {
      surfaceId: 'repair-surface',
      components: [{
        id: 'repair-button',
        component: 'Button',
        child: 'real-label',
        action: { event: { name: 'repair' } },
      }],
    },
  }];

  service.publish({ routing: { chatId: 'chat-a' }, messages });
  assert.equal(persisted, true);
});
