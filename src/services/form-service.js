import { randomUUID } from 'node:crypto';
import { ServiceError } from './service-error.js';

const FIELD_TYPES = new Set([
  'text',
  'textarea',
  'select',
  'multiselect',
  'number',
  'date',
  'file',
]);
const FIELD_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

function requiredString(value, name, maxLength) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ServiceError(400, 'invalid_request', `${name} is required`);
  }
  const normalized = value.trim();
  if (normalized.length > maxLength) {
    throw new ServiceError(400, 'invalid_request', `${name} is too long`);
  }
  return normalized;
}

function optionalString(value, name, maxLength) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') {
    throw new ServiceError(400, 'invalid_request', `${name} must be a string`);
  }
  if (value.length > maxLength) {
    throw new ServiceError(400, 'invalid_request', `${name} is too long`);
  }
  return value;
}

function optionalFiniteNumber(value, name) {
  if (value == null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ServiceError(400, 'invalid_request', `${name} must be a finite number`);
  }
  return value;
}

function normalizeFields(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ServiceError(400, 'invalid_request', 'fields must contain at least one field');
  }
  if (value.length > 100) {
    throw new ServiceError(400, 'invalid_request', 'fields cannot contain more than 100 fields');
  }

  const ids = new Set();
  return value.map((field, index) => {
    if (!field || typeof field !== 'object' || Array.isArray(field)) {
      throw new ServiceError(400, 'invalid_request', `fields[${index}] must be an object`);
    }

    const id = requiredString(field.id, `fields[${index}].id`, 64);
    if (!FIELD_ID_PATTERN.test(id)) {
      throw new ServiceError(
        400,
        'invalid_request',
        `fields[${index}].id must start with a letter and contain only letters, numbers, ., _, or -`,
      );
    }
    if (ids.has(id)) {
      throw new ServiceError(400, 'invalid_request', `duplicate field id: ${id}`);
    }
    ids.add(id);

    const type = requiredString(field.type, `fields[${index}].type`, 32);
    if (!FIELD_TYPES.has(type)) {
      throw new ServiceError(400, 'invalid_request', `unsupported field type: ${type}`);
    }

    const normalized = {
      id,
      label: requiredString(field.label, `fields[${index}].label`, 500),
      type,
      required: field.required !== false,
    };
    const placeholder = optionalString(field.placeholder, `fields[${index}].placeholder`, 500);
    if (placeholder != null) normalized.placeholder = placeholder;

    if (type === 'select' || type === 'multiselect') {
      if (!Array.isArray(field.options) || field.options.length === 0) {
        throw new ServiceError(400, 'invalid_request', `${id}.options must not be empty`);
      }
      normalized.options = field.options.map((option, optionIndex) =>
        requiredString(option, `${id}.options[${optionIndex}]`, 200));
      if (new Set(normalized.options).size !== normalized.options.length) {
        throw new ServiceError(400, 'invalid_request', `${id}.options must be unique`);
      }
    }

    if (type === 'number') {
      const min = optionalFiniteNumber(field.min, `${id}.min`);
      const max = optionalFiniteNumber(field.max, `${id}.max`);
      const step = optionalFiniteNumber(field.step, `${id}.step`);
      if (min !== undefined) normalized.min = min;
      if (max !== undefined) normalized.max = max;
      if (step !== undefined) {
        if (step <= 0) {
          throw new ServiceError(400, 'invalid_request', `${id}.step must be greater than zero`);
        }
        normalized.step = step;
      }
      if (min !== undefined && max !== undefined && min > max) {
        throw new ServiceError(400, 'invalid_request', `${id}.min cannot exceed max`);
      }
    }

    if (type === 'file') {
      const accept = optionalString(field.accept, `${id}.accept`, 500);
      if (accept != null) normalized.accept = accept;
    }
    return normalized;
  });
}

function isBlank(value) {
  return value == null || value === '' || (Array.isArray(value) && value.length === 0);
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function fileMatchesAccept(file, accept) {
  if (!accept) return true;
  const mimeType = file.mimeType.toLowerCase();
  const originalName = file.originalName.toLowerCase();
  return accept.split(',').some((rawRule) => {
    const rule = rawRule.trim().toLowerCase();
    if (!rule) return false;
    if (rule.startsWith('.')) return originalName.endsWith(rule);
    if (rule.endsWith('/*')) return mimeType.startsWith(rule.slice(0, -1));
    return mimeType === rule;
  });
}

function normalizeAnswers(form, value, files) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ServiceError(400, 'invalid_answers', 'answers must be an object');
  }

  const fields = new Map(form.fields.map((field) => [field.id, field]));
  for (const answerId of Object.keys(value)) {
    if (!fields.has(answerId)) {
      throw new ServiceError(400, 'invalid_answers', `unknown answer field: ${answerId}`);
    }
  }

  const filesByField = new Map();
  for (const file of files) {
    const field = fields.get(file.fieldId);
    if (!field || field.type !== 'file') {
      throw new ServiceError(400, 'invalid_answers', `unknown file field: ${file.fieldId}`);
    }
    if (filesByField.has(file.fieldId)) {
      throw new ServiceError(400, 'invalid_answers', `only one file is allowed for ${file.fieldId}`);
    }
    filesByField.set(file.fieldId, file);
  }

  const answers = {};
  const fileRows = [];
  for (const field of form.fields) {
    if (field.type === 'file') {
      const file = filesByField.get(field.id);
      if (!file) {
        if (field.required) {
          throw new ServiceError(400, 'invalid_answers', `${field.id} is required`);
        }
        continue;
      }
      if (!fileMatchesAccept(file, field.accept)) {
        throw new ServiceError(
          400,
          'invalid_answers',
          `${field.id} does not match the accepted file type`,
        );
      }
      answers[field.id] = {
        fileId: file.id,
        originalName: file.originalName,
        mimeType: file.mimeType,
        size: file.size,
        diskPath: file.diskPath,
      };
      fileRows.push(file);
      continue;
    }

    const answer = value[field.id];
    if (field.required && isBlank(answer)) {
      throw new ServiceError(400, 'invalid_answers', `${field.id} is required`);
    }
    if (isBlank(answer)) continue;

    if ((field.type === 'text' || field.type === 'textarea') && typeof answer !== 'string') {
      throw new ServiceError(400, 'invalid_answers', `${field.id} must be a string`);
    }
    if (field.type === 'select' && !field.options.includes(answer)) {
      throw new ServiceError(400, 'invalid_answers', `${field.id} must be one of its options`);
    }
    if (field.type === 'multiselect') {
      if (!Array.isArray(answer) || answer.some((item) => !field.options.includes(item))) {
        throw new ServiceError(400, 'invalid_answers', `${field.id} contains an invalid option`);
      }
      if (new Set(answer).size !== answer.length) {
        throw new ServiceError(400, 'invalid_answers', `${field.id} contains duplicate options`);
      }
    }
    if (field.type === 'number') {
      const number = typeof answer === 'number' ? answer : Number(answer);
      if (!Number.isFinite(number)) {
        throw new ServiceError(400, 'invalid_answers', `${field.id} must be a finite number`);
      }
      if (field.min !== undefined && number < field.min) {
        throw new ServiceError(400, 'invalid_answers', `${field.id} must be at least ${field.min}`);
      }
      if (field.max !== undefined && number > field.max) {
        throw new ServiceError(400, 'invalid_answers', `${field.id} must be at most ${field.max}`);
      }
    }
    if (field.type === 'date' && (typeof answer !== 'string' || !validDate(answer))) {
      throw new ServiceError(400, 'invalid_answers', `${field.id} must be a valid YYYY-MM-DD date`);
    }
    answers[field.id] = answer;
  }

  return { answers, fileRows };
}

export function toClientForm(form) {
  return {
    id: form.id,
    chatId: form.routing.chatId,
    title: form.title,
    fields: form.fields,
    status: form.status,
    createdAt: form.createdAt,
    updatedAt: form.updatedAt,
    expiresAt: form.expiresAt,
  };
}

export function toWaitResult(form) {
  const result = { id: form.id, status: form.status };
  if (form.status === 'answered') result.answers = form.answers;
  if (form.status === 'cancelled') result.reason = form.reason;
  return result;
}

export class FormService {
  constructor({
    formStore,
    waitService,
    connections,
    formTimeoutSeconds,
    now = () => new Date(),
    idFactory = () => `form_${randomUUID()}`,
    logger = console,
  }) {
    this.formStore = formStore;
    this.waitService = waitService;
    this.connections = connections;
    this.formTimeoutSeconds = formTimeoutSeconds;
    this.now = now;
    this.idFactory = idFactory;
    this.logger = logger;
  }

  create(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new ServiceError(400, 'invalid_request', 'request body must be an object');
    }
    if (!payload.routing || typeof payload.routing !== 'object') {
      throw new ServiceError(400, 'invalid_request', 'routing is required');
    }

    const chatId = requiredString(payload.routing.chatId, 'routing.chatId', 256);
    const createdDate = this.now();
    const createdAt = createdDate.toISOString();
    const form = this.formStore.create({
      id: this.idFactory(),
      routing: {
        chatId,
        senderId: optionalString(payload.routing.senderId, 'routing.senderId', 256),
        sessionKey: optionalString(payload.routing.sessionKey, 'routing.sessionKey', 512),
        turnId: optionalString(payload.routing.turnId, 'routing.turnId', 256),
        channel: optionalString(payload.routing.channel, 'routing.channel', 128),
      },
      source: {
        agent: optionalString(payload.source?.agent, 'source.agent', 128) || 'nanobot',
        tool: optionalString(payload.source?.tool, 'source.tool', 128) || 'ask_user_questions',
      },
      title: optionalString(payload.title, 'title', 500),
      fields: normalizeFields(payload.fields),
      createdAt,
      expiresAt: new Date(
        createdDate.getTime() + this.formTimeoutSeconds * 1000,
      ).toISOString(),
    });

    const delivered = this.connections.sendToChat(chatId, {
      event: 'form:created',
      data: toClientForm(form),
    });
    this.log('form.created', form, { delivered });
    return form;
  }

  get(id) {
    const form = this.formStore.get(id);
    if (!form) throw new ServiceError(404, 'form_not_found', 'form not found');
    return form;
  }

  listPending(chatId) {
    return this.formStore.listByChat(requiredString(chatId, 'chatId', 256), 'pending');
  }

  answer(id, rawAnswers, files = []) {
    const form = this.get(id);
    if (form.status !== 'pending') {
      throw new ServiceError(409, 'form_not_pending', `form is already ${form.status}`);
    }
    const { answers, fileRows } = normalizeAnswers(form, rawAnswers, files);
    const answered = this.formStore.answer(id, answers, fileRows, this.now().toISOString());
    if (!answered) {
      throw new ServiceError(409, 'form_not_pending', 'form is no longer pending');
    }
    this.finish(answered, 'form:answered');
    return answered;
  }

  cancel(id, reason) {
    const form = this.get(id);
    if (form.status !== 'pending') {
      throw new ServiceError(409, 'form_not_pending', `form is already ${form.status}`);
    }
    const normalizedReason = optionalString(reason, 'reason', 500) || 'user_cancelled';
    const cancelled = this.formStore.cancel(id, normalizedReason, this.now().toISOString());
    if (!cancelled) {
      throw new ServiceError(409, 'form_not_pending', 'form is no longer pending');
    }
    this.finish(cancelled, 'form:cancelled');
    return cancelled;
  }

  expireDue() {
    const expired = this.formStore.expireDue(this.now().toISOString());
    for (const form of expired) this.finish(form, 'form:expired');
    return expired;
  }

  finish(form, event) {
    this.waitService.notify(form);
    this.connections.sendToChat(form.routing.chatId, {
      event,
      data: toClientForm(form),
    });
    this.log(event.replace(':', '.'), form);
  }

  log(event, form, extra = {}) {
    this.logger.info(JSON.stringify({
      event,
      formId: form.id,
      chatId: form.routing.chatId,
      turnId: form.routing.turnId,
      status: form.status,
      ...extra,
    }));
  }
}