# WebSocket Protocol

## Connection

Connect to `/ws` on the AskPanel origin. Use `wss` when the page uses HTTPS. Cross-origin
browser upgrades are allowed so Vanna can embed AskPanel while running on another origin. The
maximum incoming message size is 1 MiB.

The server first sends:

```json
{"event": "connected", "data": {"subscribed": false}}
```

Within 10 seconds, subscribe to one chat:

```json
{"type": "subscribe", "chatId": "chat-123"}
```

The server confirms the routing key and includes the current durable A2UI snapshots:

```json
{
  "event": "subscribed",
  "data": {
    "chatId": "chat-123",
    "surfaces": [
      {
        "id": "a2ui_...",
        "chatId": "chat-123",
        "turnId": "turn-123",
        "surfaceId": "offline-devices",
        "protocolVersion": "v0.9.1",
        "messages": [],
        "status": "active",
        "createdAt": "...",
        "updatedAt": "..."
      }
    ]
  }
}
```

A later valid subscription on the same socket replaces the previous subscription.

## Server events

Event messages have the shape `{"event":"<name>","data":{...}}`.

Supported form events:

- `form:created`
- `form:answered`
- `form:cancelled`
- `form:expired`

The form data object is browser-safe and does not contain answers or private routing metadata.

Supported A2UI events:

- `a2ui:created`
- `a2ui:updated`
- `a2ui:actioned`
- `a2ui:cancelled`
- `a2ui:deleted`

Each A2UI event contains the complete browser-safe persisted message stream, protocol version,
surface status, `chatId`, and optional `turnId`. This lets the Vanna timeline replace its local
snapshot deterministically instead of merging transient socket fragments.

## Client A2UI Action

After subscribing, the renderer may send one structured Action for an active surface:

```json
{
  "type": "a2ui_action",
  "id": "a2ui_...",
  "envelope": {
    "message": {
      "version": "v0.9.1",
      "action": {
        "name": "inspect_devices",
        "surfaceId": "offline-devices",
        "sourceComponentId": "inspect",
        "timestamp": "2026-08-27T01:01:00.000Z",
        "context": {"road": "海八路"}
      }
    },
    "dataModel": {
      "version": "v0.9.1",
      "surfaces": {}
    }
  }
}
```

The socket must be subscribed to the same `chatId` as the persisted surface. The daemon validates
the protocol envelope and performs exactly one `active -> actioned` transition. Success is
broadcast as `a2ui:actioned`; errors use the normal `error` event.

Protocol errors do not close a healthy connection:

```json
{
  "event": "error",
  "data": {"code": "invalid_a2ui_action", "message": "A2UI action failed"}
}
```

## Heartbeat and recovery

The server sends WebSocket ping frames every 30 seconds and terminates clients that fail the next
heartbeat check. Clients should reconnect with backoff and repeat the subscription. Its
`subscribed.data.surfaces` snapshot recovers A2UI state; browser panels can also call:

```text
GET /api/bootstrap?chatId=<chat-id>
```

WebSocket events are transient. SQLite, not the socket, remains the source of truth.

## Reverse proxy

The proxy must forward WebSocket upgrade headers plus the original host and protocol. For the
supported `/ask-panel/` subpath example, see [DEPLOY.md](DEPLOY.md).

