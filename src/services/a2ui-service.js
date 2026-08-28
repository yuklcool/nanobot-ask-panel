import { randomUUID } from 'node:crypto';
import {
  BASIC_COMPONENTS,
  validateBasicComponent,
} from './a2ui-component-validator.js';
import { ServiceError } from './service-error.js';

export const A2UI_BASIC_CATALOG_ID = 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json';
export const A2UI_SUPPORTED_VERSIONS = new Set(['v0.9', 'v0.9.1']);

const MESSAGE_OPERATIONS = [
  'createSurface',
  'updateComponents',
  'updateDataModel',
  'deleteSurface',
];
const ID_PATTERN = /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/;
const FUNCTION_RETURN_TYPES = new Set([
  'string',
  'number',
  'boolean',
  'array',
  'object',
  'any',
  'void',
]);

function requiredString(value, name, maximum = 256) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ServiceError(400, 'invalid_a2ui', `${name} is required`);
  }
  const normalized = value.trim();
  if (normalized.length > maximum) {
    throw new ServiceError(400, 'invalid_a2ui', `${name} is too long`);
  }
  return normalized;
}

function optionalString(value, name, maximum = 256) {
  if (value == null || value === '') return null;
  return requiredString(value, name, maximum);
}

function plainObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ServiceError(400, 'invalid_a2ui', `${name} must be an object`);
  }
  return value;
}

function exactKeys(value, allowed, name) {
  const extras = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extras.length) {
    throw new ServiceError(400, 'invalid_a2ui', `${name} contains unsupported keys: ${extras.join(', ')}`);
  }
}

function normalizedId(value, name) {
  const id = requiredString(value, name, 128);
  if (!ID_PATTERN.test(id)) {
    throw new ServiceError(
      400,
      'invalid_a2ui',
      `${name} must start with a letter and contain only letters, numbers, ., _, :, or -`,
    );
  }
  return id;
}

function validateButton(component, componentIndex) {
  const path = `components[${componentIndex}]`;
  if (Object.hasOwn(component, 'text')) {
    throw new ServiceError(
      400,
      'invalid_a2ui',
      `${path}.text is not supported for Button; reference a separate Text child`,
    );
  }
  normalizedId(component.child, `${path}.child`);
  const action = plainObject(component.action, `${path}.action`);
  const actionKeys = Object.keys(action);
  if (
    actionKeys.length !== 1
    || !['event', 'functionCall'].includes(actionKeys[0])
  ) {
    throw new ServiceError(
      400,
      'invalid_a2ui',
      `${path}.action must contain exactly one of event or functionCall`,
    );
  }
  if (Object.hasOwn(action, 'event')) {
    const event = plainObject(action.event, `${path}.action.event`);
    exactKeys(event, ['name', 'context'], `${path}.action.event`);
    requiredString(event.name, `${path}.action.event.name`, 128);
    if (event.context != null) plainObject(event.context, `${path}.action.event.context`);
    return;
  }
  const functionCall = plainObject(action.functionCall, `${path}.action.functionCall`);
  exactKeys(functionCall, ['call', 'args', 'returnType'], `${path}.action.functionCall`);
  requiredString(functionCall.call, `${path}.action.functionCall.call`, 128);
  if (functionCall.args != null) plainObject(functionCall.args, `${path}.action.functionCall.args`);
  if (
    functionCall.returnType != null
    && !FUNCTION_RETURN_TYPES.has(functionCall.returnType)
  ) {
    throw new ServiceError(
      400,
      'invalid_a2ui',
      `${path}.action.functionCall.returnType is not supported`,
    );
  }
}

function validateComponents(components, messageIndex) {
  if (!Array.isArray(components) || components.length === 0 || components.length > 200) {
    throw new ServiceError(
      400,
      'invalid_a2ui',
      `messages[${messageIndex}].updateComponents.components must contain 1 to 200 items`,
    );
  }
  const ids = new Set();
  for (const [componentIndex, raw] of components.entries()) {
    const component = plainObject(
      raw,
      `messages[${messageIndex}].updateComponents.components[${componentIndex}]`,
    );
    const id = normalizedId(component.id, `components[${componentIndex}].id`);
    if (ids.has(id)) {
      throw new ServiceError(400, 'invalid_a2ui', `duplicate component id in one update: ${id}`);
    }
    ids.add(id);
    const type = requiredString(component.component, `components[${componentIndex}].component`, 64);
    if (!BASIC_COMPONENTS.has(type)) {
      throw new ServiceError(400, 'unsupported_a2ui_component', `unsupported basic component: ${type}`);
    }
    if (type === 'Button') validateButton(component, componentIndex);
    validateBasicComponent(
      component,
      type,
      `messages[${messageIndex}].updateComponents.components[${componentIndex}]`,
    );
  }
}

function validateComponentReferences(messages) {
  const componentsById = new Map();
  const references = [];
  const addReference = (path, targetId, type, componentId) => {
    references.push({ path, targetId, type, componentId });
  };

  for (const [messageIndex, message] of messages.entries()) {
    const components = message.updateComponents?.components;
    if (!components) continue;
    for (const [componentIndex, component] of components.entries()) {
      const path = `messages[${messageIndex}].updateComponents.components[${componentIndex}]`;
      componentsById.set(component.id, { component, path });
    }
  }

  const componentTypes = new Map(
    [...componentsById].map(([id, definition]) => [id, definition.component.component]),
  );
  for (const { component, path } of componentsById.values()) {
    const { id, component: type } = component;
    if (type === 'Button' || type === 'Card') {
      addReference(`${path}.child`, component.child, type, id);
    } else if (type === 'Modal') {
      addReference(`${path}.trigger`, component.trigger, type, id);
      addReference(`${path}.content`, component.content, type, id);
    } else if (type === 'Row' || type === 'Column' || type === 'List') {
      if (Array.isArray(component.children)) {
        component.children.forEach((child, childIndex) => {
          addReference(`${path}.children[${childIndex}]`, child, type, id);
        });
      } else {
        addReference(`${path}.children.componentId`, component.children.componentId, type, id);
      }
    } else if (type === 'Tabs') {
      component.tabs.forEach((tab, tabIndex) => {
        addReference(`${path}.tabs[${tabIndex}].child`, tab.child, type, id);
      });
    }
  }

  for (const reference of references) {
    if (!componentTypes.has(reference.targetId)) {
      throw new ServiceError(
        400,
        'invalid_a2ui',
        `${reference.path} references missing component ${reference.targetId} `
          + `for ${reference.type} ${reference.componentId}`,
      );
    }
    if (
      reference.type === 'Button'
      && !['Text', 'Icon'].includes(componentTypes.get(reference.targetId))
    ) {
      throw new ServiceError(
        400,
        'invalid_a2ui',
        `${reference.path} must reference a Text or Icon component; `
          + `${reference.targetId} is ${componentTypes.get(reference.targetId)}`,
      );
    }
  }
}

export function normalizeA2uiMessages(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new ServiceError(400, 'invalid_a2ui', 'messages must contain 1 to 100 A2UI messages');
  }
  if (JSON.stringify(value).length > 512 * 1024) {
    throw new ServiceError(413, 'a2ui_too_large', 'A2UI messages exceed the 512 KiB limit');
  }

  let surfaceId = '';
  let protocolVersion = '';
  let totalComponents = 0;
  let deleted = false;
  const messages = value.map((rawMessage, index) => {
    const message = plainObject(rawMessage, `messages[${index}]`);
    const version = requiredString(message.version, `messages[${index}].version`, 16);
    if (!A2UI_SUPPORTED_VERSIONS.has(version)) {
      throw new ServiceError(400, 'unsupported_a2ui_version', `unsupported A2UI version: ${version}`);
    }
    if (protocolVersion && protocolVersion !== version) {
      throw new ServiceError(400, 'invalid_a2ui', 'all messages must use the same A2UI version');
    }
    protocolVersion = version;

    const operations = MESSAGE_OPERATIONS.filter((operation) => operation in message);
    if (operations.length !== 1 || Object.keys(message).length !== 2) {
      throw new ServiceError(
        400,
        'invalid_a2ui',
        `messages[${index}] must contain version and exactly one A2UI operation`,
      );
    }
    if (deleted) {
      throw new ServiceError(400, 'invalid_a2ui', 'deleteSurface must be the final message');
    }

    const operation = operations[0];
    const payload = plainObject(message[operation], `messages[${index}].${operation}`);
    const currentSurfaceId = normalizedId(payload.surfaceId, `${operation}.surfaceId`);
    if (surfaceId && surfaceId !== currentSurfaceId) {
      throw new ServiceError(400, 'invalid_a2ui', 'all messages must target the same surfaceId');
    }
    surfaceId = currentSurfaceId;

    if (operation === 'createSurface') {
      exactKeys(payload, ['surfaceId', 'catalogId', 'theme', 'sendDataModel'], 'createSurface');
      if (payload.catalogId !== A2UI_BASIC_CATALOG_ID) {
        throw new ServiceError(
          400,
          'unsupported_a2ui_catalog',
          `only the trusted A2UI basic catalog is supported: ${A2UI_BASIC_CATALOG_ID}`,
        );
      }
      if (payload.sendDataModel != null && typeof payload.sendDataModel !== 'boolean') {
        throw new ServiceError(400, 'invalid_a2ui', 'createSurface.sendDataModel must be boolean');
      }
      if (payload.theme != null) plainObject(payload.theme, 'createSurface.theme');
    } else if (operation === 'updateComponents') {
      exactKeys(payload, ['surfaceId', 'components'], 'updateComponents');
      validateComponents(payload.components, index);
      totalComponents += payload.components.length;
      if (totalComponents > 500) {
        throw new ServiceError(413, 'a2ui_too_large', 'A2UI surface exceeds 500 component updates');
      }
    } else if (operation === 'updateDataModel') {
      exactKeys(payload, ['surfaceId', 'path', 'value'], 'updateDataModel');
      if (!Object.hasOwn(payload, 'value')) {
        throw new ServiceError(400, 'invalid_a2ui', 'updateDataModel.value is required');
      }
      if (payload.path != null) requiredString(payload.path, 'updateDataModel.path', 512);
    } else {
      exactKeys(payload, ['surfaceId'], 'deleteSurface');
      deleted = true;
    }

    return structuredClone(message);
  });

  return { messages, surfaceId, protocolVersion, deleted };
}

function normalizeRouting(value) {
  const routing = plainObject(value, 'routing');
  return {
    chatId: requiredString(routing.chatId, 'routing.chatId', 256),
    senderId: optionalString(routing.senderId, 'routing.senderId', 256),
    sessionKey: optionalString(routing.sessionKey, 'routing.sessionKey', 512),
    turnId: optionalString(routing.turnId, 'routing.turnId', 256),
    channel: optionalString(routing.channel, 'routing.channel', 128),
  };
}

function normalizeActionEnvelope(surface, value) {
  const body = plainObject(value, 'request body');
  exactKeys(body, ['message', 'dataModel'], 'request body');
  const message = plainObject(body.message, 'message');
  exactKeys(message, ['version', 'action'], 'message');
  const version = requiredString(message.version, 'message.version', 16);
  if (version !== surface.protocolVersion) {
    throw new ServiceError(400, 'invalid_a2ui_action', 'action version does not match the surface');
  }
  const action = plainObject(message.action, 'message.action');
  exactKeys(
    action,
    ['name', 'surfaceId', 'sourceComponentId', 'timestamp', 'context'],
    'message.action',
  );
  const normalized = {
    name: normalizedId(action.name, 'message.action.name'),
    surfaceId: normalizedId(action.surfaceId, 'message.action.surfaceId'),
    sourceComponentId: normalizedId(
      action.sourceComponentId,
      'message.action.sourceComponentId',
    ),
    timestamp: requiredString(action.timestamp, 'message.action.timestamp', 64),
    context: plainObject(action.context, 'message.action.context'),
  };
  if (!Number.isFinite(Date.parse(normalized.timestamp))) {
    throw new ServiceError(400, 'invalid_a2ui_action', 'message.action.timestamp must be ISO 8601');
  }
  if (normalized.surfaceId !== surface.surfaceId) {
    throw new ServiceError(400, 'invalid_a2ui_action', 'action surfaceId does not match the record');
  }
  if (body.dataModel != null) plainObject(body.dataModel, 'dataModel');
  return {
    message: { version, action: normalized },
    ...(body.dataModel == null ? {} : { dataModel: structuredClone(body.dataModel) }),
  };
}

export function toClientA2uiSurface(surface) {
  return {
    id: surface.id,
    chatId: surface.routing.chatId,
    turnId: surface.routing.turnId,
    surfaceId: surface.surfaceId,
    protocolVersion: surface.protocolVersion,
    messages: surface.messages,
    status: surface.status,
    action: surface.action,
    createdAt: surface.createdAt,
    updatedAt: surface.updatedAt,
  };
}

export function toA2uiWaitResult(surface) {
  const result = {
    id: surface.id,
    surfaceId: surface.surfaceId,
    status: surface.status,
  };
  if (surface.status === 'actioned') Object.assign(result, surface.action);
  return result;
}

export class A2uiService {
  constructor({ store, waitService, connections, now = () => new Date(), logger = console }) {
    this.store = store;
    this.waitService = waitService;
    this.connections = connections;
    this.now = now;
    this.logger = logger;
  }

  publish(payload) {
    const request = plainObject(payload, 'request body');
    const routing = normalizeRouting(request.routing);
    const normalized = normalizeA2uiMessages(request.messages);
    const replace = request.replace === true;
    const existing = this.store.getBySurface(routing.chatId, normalized.surfaceId);

    if (!existing || replace) {
      if (!('createSurface' in normalized.messages[0])) {
        throw new ServiceError(
          409,
          'a2ui_create_required',
          'new or replaced surfaces must start with createSurface',
        );
      }
      validateComponentReferences(normalized.messages);
    } else {
      if (existing.status === 'deleted') {
        throw new ServiceError(409, 'a2ui_replace_required', 'deleted surfaces must be replaced');
      }
      if (normalized.messages.some((message) => 'createSurface' in message)) {
        throw new ServiceError(
          409,
          'a2ui_surface_exists',
          'append updates cannot contain createSurface; set replace to true',
        );
      }
      if (existing.protocolVersion !== normalized.protocolVersion) {
        throw new ServiceError(409, 'a2ui_version_mismatch', 'surface updates must keep one version');
      }
      if (!normalized.deleted) {
        validateComponentReferences([...existing.messages, ...normalized.messages]);
      }
    }

    const createdAt = this.now().toISOString();
    const { surface, created } = this.store.upsert({
      id: !replace && existing ? existing.id : `a2ui_${randomUUID()}`,
      surfaceId: normalized.surfaceId,
      routing,
      source: {
        agent: optionalString(request.source?.agent, 'source.agent', 128) || 'nanobot',
        tool: optionalString(request.source?.tool, 'source.tool', 128) || 'render_a2ui',
      },
      protocolVersion: normalized.protocolVersion,
      messages: normalized.messages,
      status: normalized.deleted ? 'deleted' : 'active',
      createdAt,
    }, replace);

    const event = normalized.deleted ? 'a2ui:deleted' : created ? 'a2ui:created' : 'a2ui:updated';
    const delivered = this.connections.sendToChat(
      routing.chatId,
      { event, data: toClientA2uiSurface(surface) },
    );
    this.log(event.replace(':', '.'), surface, { delivered, replace });
    return surface;
  }

  get(id) {
    const surface = this.store.get(id);
    if (!surface) throw new ServiceError(404, 'a2ui_surface_not_found', 'A2UI surface not found');
    return surface;
  }

  listVisible(chatId) {
    return this.store.listVisibleByChat(requiredString(chatId, 'chatId', 256));
  }

  action(id, payload) {
    const surface = this.get(id);
    if (surface.status !== 'active') {
      throw new ServiceError(409, 'a2ui_surface_not_active', `surface is already ${surface.status}`);
    }
    const envelope = normalizeActionEnvelope(surface, payload);
    const actioned = this.store.recordAction(id, envelope, this.now().toISOString());
    if (!actioned) {
      throw new ServiceError(409, 'a2ui_surface_not_active', 'surface is no longer active');
    }
    this.waitService.notify(actioned);
    this.connections.sendToChat(
      actioned.routing.chatId,
      { event: 'a2ui:actioned', data: toClientA2uiSurface(actioned) },
    );
    this.log('a2ui.actioned', actioned, { actionName: envelope.message.action.name });
    return actioned;
  }

  cancel(id) {
    const surface = this.get(id);
    if (surface.status !== 'active') return surface;
    const cancelled = this.store.cancel(id, this.now().toISOString());
    if (!cancelled) return this.get(id);
    this.waitService.notify(cancelled);
    this.connections.sendToChat(
      cancelled.routing.chatId,
      { event: 'a2ui:cancelled', data: toClientA2uiSurface(cancelled) },
    );
    this.log('a2ui.cancelled', cancelled);
    return cancelled;
  }

  log(event, surface, extra = {}) {
    this.logger.info(JSON.stringify({
      event,
      id: surface.id,
      surfaceId: surface.surfaceId,
      chatId: surface.routing.chatId,
      turnId: surface.routing.turnId,
      status: surface.status,
      ...extra,
    }));
  }
}
