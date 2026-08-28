const TERMINAL_STATUSES = new Set(['actioned', 'cancelled', 'deleted']);

function parseJson(value, fallback) {
  if (value == null) return fallback;
  return JSON.parse(value);
}

function toSurface(row) {
  if (!row) return null;
  return {
    id: row.id,
    surfaceId: row.surface_id,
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
    protocolVersion: row.protocol_version,
    messages: parseJson(row.messages_json, []),
    status: row.status,
    action: parseJson(row.action_json, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    actionAt: row.action_at,
  };
}

export class A2uiStore {
  constructor(database) {
    this.database = database;
    this.insertStatement = database.prepare(`
      INSERT INTO a2ui_surfaces (
        id, chat_id, surface_id, sender_id, session_key, turn_id, channel,
        source_agent, source_tool, protocol_version, messages_json, status,
        created_at, updated_at
      ) VALUES (
        @id, @chatId, @surfaceId, @senderId, @sessionKey, @turnId, @channel,
        @sourceAgent, @sourceTool, @protocolVersion, @messagesJson, @status,
        @createdAt, @createdAt
      )
    `);
    this.getStatement = database.prepare('SELECT * FROM a2ui_surfaces WHERE id = ?');
    this.getBySurfaceStatement = database.prepare(`
      SELECT * FROM a2ui_surfaces WHERE chat_id = ? AND surface_id = ?
      ORDER BY created_at DESC, rowid DESC
      LIMIT 1
    `);
    this.listVisibleStatement = database.prepare(`
      SELECT * FROM a2ui_surfaces
      WHERE chat_id = @chatId AND status IN ('active', 'actioned', 'cancelled')
      ORDER BY created_at ASC, rowid ASC
    `);
    this.updateStatement = database.prepare(`
      UPDATE a2ui_surfaces
      SET sender_id = @senderId,
          session_key = @sessionKey,
          turn_id = @turnId,
          channel = @channel,
          source_agent = @sourceAgent,
          source_tool = @sourceTool,
          protocol_version = @protocolVersion,
          messages_json = @messagesJson,
          status = @status,
          action_json = NULL,
          action_at = NULL,
          updated_at = @updatedAt
      WHERE id = @id
    `);
    this.actionStatement = database.prepare(`
      UPDATE a2ui_surfaces
      SET status = 'actioned', action_json = @actionJson,
          action_at = @now, updated_at = @now
      WHERE id = @id AND status = 'active' AND action_json IS NULL
    `);
    this.cancelStatement = database.prepare(`
      UPDATE a2ui_surfaces
      SET status = 'cancelled', updated_at = @now
      WHERE id = @id AND status = 'active'
    `);

    this.upsertTransaction = database.transaction((surface, replace) => {
      const existing = this.getBySurface(surface.routing.chatId, surface.surfaceId);
      if (!existing || replace) {
        this.insertStatement.run({
          id: surface.id,
          chatId: surface.routing.chatId,
          surfaceId: surface.surfaceId,
          senderId: surface.routing.senderId ?? null,
          sessionKey: surface.routing.sessionKey ?? null,
          turnId: surface.routing.turnId ?? null,
          channel: surface.routing.channel ?? null,
          sourceAgent: surface.source.agent,
          sourceTool: surface.source.tool,
          protocolVersion: surface.protocolVersion,
          messagesJson: JSON.stringify(surface.messages),
          status: surface.status,
          createdAt: surface.createdAt,
        });
        return { surface: this.get(surface.id), created: true };
      }

      const messages = [...existing.messages, ...surface.messages];
      this.updateStatement.run({
        id: existing.id,
        senderId: surface.routing.senderId ?? existing.routing.senderId ?? null,
        sessionKey: surface.routing.sessionKey ?? existing.routing.sessionKey ?? null,
        turnId: surface.routing.turnId ?? existing.routing.turnId ?? null,
        channel: surface.routing.channel ?? existing.routing.channel ?? null,
        sourceAgent: surface.source.agent,
        sourceTool: surface.source.tool,
        protocolVersion: surface.protocolVersion,
        messagesJson: JSON.stringify(messages),
        status: surface.status,
        updatedAt: surface.createdAt,
      });
      return { surface: this.get(existing.id), created: false };
    });
  }

  upsert(surface, replace = false) {
    return this.upsertTransaction(surface, replace);
  }

  get(id) {
    return toSurface(this.getStatement.get(id));
  }

  getBySurface(chatId, surfaceId) {
    return toSurface(this.getBySurfaceStatement.get(chatId, surfaceId));
  }

  listVisibleByChat(chatId) {
    return this.listVisibleStatement.all({ chatId }).map(toSurface);
  }

  recordAction(id, action, now = new Date().toISOString()) {
    const result = this.actionStatement.run({ id, actionJson: JSON.stringify(action), now });
    return result.changes === 1 ? this.get(id) : null;
  }

  cancel(id, now = new Date().toISOString()) {
    const result = this.cancelStatement.run({ id, now });
    return result.changes === 1 ? this.get(id) : null;
  }

  isTerminal(surface) {
    return Boolean(surface && TERMINAL_STATUSES.has(surface.status));
  }
}
