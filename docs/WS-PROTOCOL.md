# WebSocket Protocol

## Connection

Connect to `/ws` on the same origin as the browser panel. Use `wss` when the page uses HTTPS.
Cross-origin browser upgrades are rejected. The maximum incoming message size is 64 KiB.

The server first sends:

```json
{"event": "connected", "data": {"subscribed": false}}
```

Within 10 seconds, subscribe to one chat:

```json
{"type": "subscribe", "chatId": "chat-123"}
```

The server confirms:

```json
{"event": "subscribed", "data": {"chatId": "chat-123"}}
```

A later valid subscription on the same socket replaces the previous subscription.

## Server events

Event messages have this shape:

```json
{"event": "form:created", "data": {"id": "form_...", "status": "pending"}}
```

Supported form events:

- `form:created`
- `form:answered`
- `form:cancelled`
- `form:expired`

The data object is the browser-safe form representation: `id`, `chatId`, `title`, `fields`,
`status`, `createdAt`, `updatedAt`, and `expiresAt`. It does not contain answers or private routing
metadata such as `senderId`, `sessionKey`, or `turnId`.

Protocol errors are sent without closing a healthy connection:

```json
{
  "event": "error",
  "data": {"code": "invalid_subscription", "message": "valid chatId is required"}
}
```

## Heartbeat and recovery

The server sends WebSocket ping frames every 30 seconds and terminates clients that fail the next
heartbeat check. Clients should reconnect with backoff, repeat the subscription, and call:

```text
GET /api/bootstrap?chatId=<chat-id>
```

Bootstrap is required because WebSocket events are transient. SQLite, not the socket, is the
source of truth.

## Reverse proxy

The proxy must forward WebSocket upgrade headers plus the original host and protocol. For the
supported `/ask-panel/` subpath example, see [DEPLOY.md](DEPLOY.md).