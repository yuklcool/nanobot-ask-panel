import { randomUUID } from 'node:crypto';
import { ServiceError } from './service-error.js';

function normalizeChatId(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ServiceError(400, 'invalid_request', 'chatId is required');
  }
  const chatId = value.trim();
  if (chatId.length > 256) {
    throw new ServiceError(400, 'invalid_request', 'chatId is too long');
  }
  return chatId;
}

export class QueueService {
  constructor({ queueStore, now = () => new Date(), idFactory = () => `queue_${randomUUID()}` }) {
    this.queueStore = queueStore;
    this.now = now;
    this.idFactory = idFactory;
  }

  enqueue(chatIdValue, notes, files = []) {
    const chatId = normalizeChatId(chatIdValue);
    if (files.length > 20) {
      throw new ServiceError(400, 'invalid_request', 'at most 20 files can be sent at once');
    }

    const createdAt = this.now().toISOString();
    const items = [];
    if (typeof notes === 'string' && notes.trim()) {
      if (notes.trim().length > 100_000) {
        throw new ServiceError(400, 'invalid_request', 'notes are too long');
      }
      items.push({
        id: this.idFactory(),
        chatId,
        type: 'text',
        payload: { text: notes.trim() },
        createdAt,
      });
    }

    for (const file of files) {
      items.push({
        id: this.idFactory(),
        chatId,
        type: file.mimeType.startsWith('image/') ? 'image' : 'file',
        payload: {
          originalName: file.originalName,
          mimeType: file.mimeType,
          size: file.size,
          diskPath: file.diskPath,
        },
        createdAt,
      });
    }

    if (items.length === 0) {
      throw new ServiceError(400, 'invalid_request', 'notes or files are required');
    }
    return this.queueStore.enqueue(items);
  }

  consume(chatIdValue) {
    return this.queueStore.consumeByChat(
      normalizeChatId(chatIdValue),
      this.now().toISOString(),
    );
  }
}