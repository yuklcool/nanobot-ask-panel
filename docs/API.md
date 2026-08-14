# REST API

The default API root is `http://127.0.0.1:13391/api`. JSON errors use this envelope:

```json
{
  "error": {
    "code": "invalid_request",
    "message": "chatId is required"
  }
}
```

All `/api` responses include `Cache-Control: no-store`.

## Access classes

| Class | Enforcement |
| --- | --- |
| Service | `Authorization: Bearer <ASK_PANEL_SERVICE_TOKEN>` when a token is configured |
| Browser write | Rejects a supplied `Origin` unless it matches the effective host and protocol |
| Browser read | No route-level authentication; protect with trusted-network or ingress policy |

The same-origin check is CSRF-style browser protection, not user authentication. It permits
clients without an `Origin` header. `chatId` is not an authentication credential.

## Health

### `GET /api/health`

Returns HTTP 200:

```json
{"ok": true}
```

## Forms

### `POST /api/forms`

Access: service.

Creates a pending form. Example body:

```json
{
  "routing": {
    "chatId": "chat-123",
    "channel": "websocket",
    "senderId": "user-123",
    "sessionKey": "websocket:chat-123",
    "turnId": "turn-123"
  },
  "source": {
    "agent": "nanobot",
    "tool": "ask_user_questions"
  },
  "title": "Release settings",
  "fields": [
    {"id": "name", "label": "Release name", "type": "text"},
    {
      "id": "channel",
      "label": "Channel",
      "type": "select",
      "options": ["stable", "preview"]
    },
    {"id": "artifact", "label": "Artifact", "type": "file", "accept": ".zip"}
  ]
}
```

Returns HTTP 201 with `id`, `status`, `createdAt`, and `expiresAt`.

Field IDs must start with a letter and contain at most 64 letters, numbers, `.`, `_`, or `-`.
There must be 1 to 100 fields. Supported field types are:

| Type | Additional properties | Stored answer |
| --- | --- | --- |
| `text` | `placeholder` | string |
| `textarea` | `placeholder` | string |
| `select` | non-empty unique `options` | one option string |
| `multiselect` | non-empty unique `options` | unique option string array |
| `number` | finite `min`, `max`; positive `step` | submitted number or numeric string |
| `date` | none | valid `YYYY-MM-DD` string |
| `file` | MIME/extension `accept` rules | file metadata object |

Every field is required unless `"required": false` is set. Empty optional answers are omitted.
File `accept` rules are enforced by both the browser control and the daemon.

### `GET /api/forms?chatId=<chat-id>`

Access: browser read. Returns pending browser-safe forms as `{"forms": [...]}`.

### `GET /api/bootstrap?chatId=<chat-id>`

Access: browser read. Returns pending browser-safe forms as `{"pending": [...]}`. The browser
uses this after page load and reconnect so WebSocket delivery is not required for recovery.

### `GET /api/forms/:id`

Access: service. Returns the complete persisted form, including routing and source metadata.

### `GET /api/forms/:id/wait?timeout=<seconds>`

Access: service. The timeout must be positive and is capped by `ASK_PANEL_WAIT_TIMEOUT`.

- HTTP 204: still pending when this wait window ended.
- HTTP 200: terminal result.

Answered result:

```json
{
  "id": "form_...",
  "status": "answered",
  "answers": {
    "channel": "stable"
  }
}
```

Cancelled results also include `reason`; expired results contain `id` and `status`.

### `POST /api/forms/:id/answer`

Access: browser write. Performs a one-time `pending -> answered` transition.

For forms without files, send JSON:

```json
{"answers": {"name": "v1.2.3", "channel": "stable"}}
```

For a file field, send `multipart/form-data`. The `answers` part contains a JSON object, and each
file part name equals its field ID. Only one upload is accepted for each file field. A successful
request returns HTTP 200. A second terminal transition returns HTTP 409.

The answer for a file is metadata, not inline content:

```json
{
  "fileId": "file_...",
  "originalName": "artifact.zip",
  "mimeType": "application/zip",
  "size": 1024,
  "diskPath": "/persistent/uploads/random-name"
}
```

### `POST /api/forms/:id/cancel`

Access: browser write. Optional JSON body: `{"reason": "user_cancelled"}`. Performs a one-time
`pending -> cancelled` transition.

## Panel queue

### `POST /api/queue`

Access: browser write. Send `multipart/form-data` with:

- `chatId`: required routing key;
- `notes`: optional non-empty text, at most 100,000 trimmed characters;
- `files`: up to 20 optional files.

At least one note or file is required. Images are classified by MIME type; other uploads use the
`file` type. Returns HTTP 201 with queued item IDs and types.

### `POST /api/queue/consume`

Access: service. Body: `{"chatId": "chat-123"}`.

Atomically returns all previously unconsumed items for only that chat:

```json
{
  "items": [
    {"id": "queue_...", "type": "text", "text": "continue", "createdAt": "..."},
    {
      "id": "queue_...",
      "type": "image",
      "originalName": "screen.png",
      "mimeType": "image/png",
      "size": 12345,
      "diskPath": "/persistent/uploads/random-name",
      "createdAt": "..."
    }
  ]
}
```

Consumed items are not returned by later calls. The response intentionally does not echo the
server-side chat routing key.