# Architecture

## Components

```mermaid
flowchart LR
    N[nanobot agent loop] --> T[nanobot AskPanel Tool Plugin]
    T -->|Bearer HTTP| D[AskPanel daemon]
    D --> S[(SQLite WAL)]
    D --> U[Persistent uploads]
    B[Browser panel] -->|Bootstrap and writes| D
    D -->|chat-scoped WebSocket events| B
```

The Python plugin and Node.js daemon are separate processes. They do not share promises, memory,
or lifecycle. HTTP and SQLite form the recovery boundary between them.

## Form workflow

1. nanobot invokes `ask_user_questions` inside an active `RequestContext`.
2. The plugin copies `channel`, `chat_id`, `sender_id`, `session_key`, and `turn_id` into server-side
   routing metadata. `chatId` is intentionally absent from the LLM-visible Tool schema.
3. The daemon validates and inserts a `pending` form into SQLite.
4. The daemon sends `form:created` to WebSocket clients subscribed to that chat. A disconnected
   browser can recover the same form with the bootstrap endpoint.
5. The plugin repeats short authenticated long-poll requests. A timeout returns HTTP 204 and does
   not change form state.
6. The browser answers or cancels the form. The SQLite update includes
   `WHERE status = 'pending'`, so only one competing terminal transition succeeds.
7. The daemon wakes local waiters and emits a chat-scoped terminal event. The plugin returns only
   the terminal status, answers, or cancellation reason to nanobot.

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> answered
    pending --> cancelled
    pending --> expired
    answered --> [*]
    cancelled --> [*]
    expired --> [*]
```

## Recovery properties

- SQLite runs in WAL mode with foreign keys and a five-second busy timeout.
- Form definitions, routing metadata, answers, status, and queue payloads survive daemon restarts.
- Files are stored outside SQLite; the database stores their absolute server-side paths and
  metadata.
- The long-poll waiter is registered before the store is re-read, preventing an answer between
  the initial route lookup and waiter registration from being missed.
- On transport errors and temporary HTTP statuses, the plugin retries wait requests with bounded
  exponential backoff. It does not retry form creation, which avoids accidental duplicate forms.
- If a nanobot turn is cancelled, the plugin makes a best-effort terminal transition to
  `cancelled`.

## Queue workflow

The browser Send area posts a note and up to 20 files with its current chat ID. The daemon writes
each item to `panel_queue`. `get_panel_queue` consumes all unconsumed rows for the current
`RequestContext.chat_id` in one SQLite transaction. Conditional updates ensure concurrent
consumers cannot receive the same row.

## WebSocket role

The connection registry is `Map<chatId, Set<WebSocket>>`. It accelerates UI updates but is never
used as durable state. Reconnection always performs an HTTP bootstrap before relying on later
events. See [WS-PROTOCOL.md](WS-PROTOCOL.md).

## Trust boundaries

Service endpoints used by the Tool Plugin are protected by an optional Bearer token. Browser
writes and WebSocket upgrades do not validate `Origin`, cross-origin pages may frame the panel,
and all API responses disable caching. These controls do not authenticate an end user:

- `chatId` is only a partition/routing key.
- browser operations may be initiated from another origin;
- browser-readable pending form endpoints do not require the service token.

Therefore remote deployments require authenticated ingress around the complete application, not
only the `/api` service endpoints.