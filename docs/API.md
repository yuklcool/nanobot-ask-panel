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
| Browser write | No route-level authentication or `Origin` validation |
| Browser read | No route-level authentication; protect with trusted-network or ingress policy |

Browser requests may come from another origin, and the panel may be embedded by cross-origin
pages. `chatId` is not an authentication credential.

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
    "tool": "legacy_form_client"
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

Access: browser read. Returns pending browser-safe forms and durable A2UI snapshots as
`{"pending": [...], "surfaces": [...]}`. The browser uses this after page load and reconnect so
WebSocket delivery is not required for recovery.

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

## A2UI surfaces

The daemon accepts A2UI `v0.9.1` (preferred) and `v0.9` messages using only the official Basic
Catalog ID `https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json`. It rejects unknown
components, raw HTML, mixed versions, mixed surface IDs, oversized streams, and malformed
messages before persistence.

### `POST /api/a2ui/surfaces`

Access: service. Creates, appends to, or deletes one durable interaction stream. With
`replace=true`, reusing a `surfaceId` starts a new interaction record and preserves previous
records in chat history. A new interaction must begin with `createSurface`; an append to the
latest interaction must omit `createSurface`.

```json
{
  "routing": {"chatId": "chat-123", "turnId": "turn-123", "channel": "websocket"},
  "source": {"agent": "nanobot", "tool": "render_a2ui"},
  "replace": false,
  "messages": [
    {
      "version": "v0.9.1",
      "createSurface": {
        "surfaceId": "offline-devices",
        "catalogId": "https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json",
        "sendDataModel": true
      }
    },
    {
      "version": "v0.9.1",
      "updateComponents": {
        "surfaceId": "offline-devices",
        "components": [
          {"id": "root", "component": "Column", "children": ["title"]},
          {"id": "title", "component": "Text", "text": "发现 12 个离线设备"}
        ]
      }
    }
  ]
}
```

Returns HTTP 201 with `id`, `surfaceId`, `protocolVersion`, `status`, `createdAt`, and `updatedAt`.

### `GET /api/a2ui/surfaces?chatId=<chat-id>`

Access: browser read. Returns active and terminal browser-visible surface snapshots as
`{"surfaces": [...]}`. Multiple interaction records may have the same `surfaceId`; their unique
`id` values identify timeline nodes. Deleted surfaces are omitted. Private routing fields are
never returned.

### `GET /api/a2ui/surfaces/:id`

Access: service. Returns the complete persisted record, including routing and source metadata.

### `GET /api/a2ui/surfaces/:id/wait?timeout=<seconds>`

Access: service. Performs a short long poll. HTTP 204 means the surface is still active. HTTP 200
returns `actioned`, `cancelled`, or `deleted`. An actioned result preserves the exact protocol
message and optional client data model. This `timeout` controls only one HTTP wait window; it is
not an overall user-action deadline. The Tool Plugin repeats short waits until its own deadline.

### `POST /api/a2ui/surfaces/:id/actions`

Access: browser write. Performs one `active -> actioned` transition. Send the A2UI client message
and optional data model without flattening them:

```json
{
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
  "dataModel": {"version": "v0.9.1", "surfaces": {}}
}
```

Cross-origin Vanna clients normally send the equivalent `a2ui_action` WebSocket command described
in [WS-PROTOCOL.md](WS-PROTOCOL.md), avoiding browser CORS dependencies.

### `POST /api/a2ui/surfaces/:id/cancel`

Access: service. Performs a best-effort `active -> cancelled` transition and wakes a waiting Tool.
The Tool Plugin calls this endpoint when the Nanobot turn is cancelled, waiting fails permanently,
or the configured overall user-action deadline is reached.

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
