const TERMINAL_STATUSES = new Set(['answered', 'cancelled', 'expired']);

function parseJson(value, fallback) {
  if (value == null) return fallback;
  return JSON.parse(value);
}

function toForm(row) {
  if (!row) return null;

  return {
    id: row.id,
    routing: {
      chatId: row.chat_id,
      senderId: row.sender_id,
      sessionKey: row.session_key,
      turnId: row.turn_id,
      channel: row.channel,
    },
    source: {
      agent: row.source_agent,
      tool: row.source_tool,
    },
    title: row.title,
    fields: parseJson(row.fields_json, []),
    status: row.status,
    answers: parseJson(row.answers_json, null),
    reason: row.cancel_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    answeredAt: row.answered_at,
    expiresAt: row.expires_at,
  };
}

export class FormStore {
  constructor(database) {
    this.database = database;
    this.insertStatement = database.prepare(`
      INSERT INTO forms (
        id, chat_id, sender_id, session_key, turn_id, channel,
        source_agent, source_tool, title, fields_json, status,
        created_at, updated_at, expires_at
      ) VALUES (
        @id, @chatId, @senderId, @sessionKey, @turnId, @channel,
        @sourceAgent, @sourceTool, @title, @fieldsJson, 'pending',
        @createdAt, @createdAt, @expiresAt
      )
    `);
    this.getStatement = database.prepare('SELECT * FROM forms WHERE id = ?');
    this.listStatement = database.prepare(`
      SELECT * FROM forms
      WHERE chat_id = @chatId
        AND (@status IS NULL OR status = @status)
      ORDER BY created_at ASC
    `);
    this.transitionStatement = database.prepare(`
      UPDATE forms
      SET status = @status,
          answers_json = @answersJson,
          cancel_reason = @reason,
          updated_at = @updatedAt,
          answered_at = @answeredAt
      WHERE id = @id AND status = 'pending'
    `);
    this.expireDueStatement = database.prepare(`
      UPDATE forms
      SET status = 'expired', updated_at = @now
      WHERE status = 'pending' AND expires_at <= @now
      RETURNING *
    `);
    this.insertFileStatement = database.prepare(`
      INSERT INTO form_files (
        id, form_id, field_id, original_name, mime_type, size, disk_path, created_at
      ) VALUES (
        @id, @formId, @fieldId, @originalName, @mimeType, @size, @diskPath, @createdAt
      )
    `);

    this.answerTransaction = database.transaction((id, answers, files, now) => {
      const result = this.transitionStatement.run({
        id,
        status: 'answered',
        answersJson: JSON.stringify(answers),
        reason: null,
        updatedAt: now,
        answeredAt: now,
      });
      if (result.changes !== 1) return null;

      for (const file of files) {
        this.insertFileStatement.run({ ...file, formId: id, createdAt: now });
      }
      return toForm(this.getStatement.get(id));
    });
  }

  create(form) {
    this.insertStatement.run({
      id: form.id,
      chatId: form.routing.chatId,
      senderId: form.routing.senderId ?? null,
      sessionKey: form.routing.sessionKey ?? null,
      turnId: form.routing.turnId ?? null,
      channel: form.routing.channel ?? null,
      sourceAgent: form.source.agent,
      sourceTool: form.source.tool,
      title: form.title ?? null,
      fieldsJson: JSON.stringify(form.fields),
      createdAt: form.createdAt,
      expiresAt: form.expiresAt,
    });
    return this.get(form.id);
  }

  get(id) {
    return toForm(this.getStatement.get(id));
  }

  listByChat(chatId, status = null) {
    return this.listStatement.all({ chatId, status }).map(toForm);
  }

  answer(id, answers, files = [], now = new Date().toISOString()) {
    return this.answerTransaction(id, answers, files, now);
  }

  cancel(id, reason, now = new Date().toISOString()) {
    const result = this.transitionStatement.run({
      id,
      status: 'cancelled',
      answersJson: null,
      reason: reason || 'user_cancelled',
      updatedAt: now,
      answeredAt: null,
    });
    return result.changes === 1 ? this.get(id) : null;
  }

  expireDue(now = new Date().toISOString()) {
    return this.expireDueStatement.all({ now }).map(toForm);
  }

  isTerminal(form) {
    return Boolean(form && TERMINAL_STATUSES.has(form.status));
  }
}