function toItem(row) {
  return {
    id: row.id,
    type: row.type,
    ...JSON.parse(row.payload_json),
    createdAt: row.created_at,
  };
}

export class QueueStore {
  constructor(database) {
    this.insertStatement = database.prepare(`
      INSERT INTO panel_queue (id, chat_id, type, payload_json, created_at)
      VALUES (@id, @chatId, @type, @payloadJson, @createdAt)
    `);
    this.selectPendingStatement = database.prepare(`
      SELECT * FROM panel_queue
      WHERE chat_id = ? AND consumed_at IS NULL
      ORDER BY created_at ASC, rowid ASC
    `);
    this.consumeStatement = database.prepare(`
      UPDATE panel_queue
      SET consumed_at = @consumedAt
      WHERE id = @id AND consumed_at IS NULL
    `);
    this.enqueueTransaction = database.transaction((items) => {
      for (const item of items) {
        this.insertStatement.run({
          id: item.id,
          chatId: item.chatId,
          type: item.type,
          payloadJson: JSON.stringify(item.payload),
          createdAt: item.createdAt,
        });
      }
    });
    this.consumeTransaction = database.transaction((chatId, consumedAt) => {
      const rows = this.selectPendingStatement.all(chatId);
      const consumed = [];
      for (const row of rows) {
        const result = this.consumeStatement.run({ id: row.id, consumedAt });
        if (result.changes === 1) consumed.push(toItem(row));
      }
      return consumed;
    });
  }

  enqueue(items) {
    this.enqueueTransaction(items);
    return items;
  }

  consumeByChat(chatId, consumedAt = new Date().toISOString()) {
    return this.consumeTransaction(chatId, consumedAt);
  }
}