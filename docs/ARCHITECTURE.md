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
    V[Vanna Vue + official A2UI Lit renderer] <-->|Surface events and Actions| D
```

The Python plugin and Node.js daemon are separate processes. They do not share promises, memory,
or lifecycle. HTTP and SQLite form the recovery boundary between them.

## Legacy form workflow

The daemon retains this API for compatibility, but plugin 0.2.0 no longer registers the
`ask_user_questions` Nanobot Tool.

1. A compatible service client creates a form with chat-scoped routing metadata.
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

## A2UI workflow

1. nanobot invokes `render_a2ui`; the plugin injects the active RequestContext routing and sends
   ordered v0.9.1 messages to the authenticated service endpoint.
2. The daemon restricts messages to the official Basic Catalog, validates version/surface
   consistency and size limits, then persists the complete stream in SQLite.
3. A chat-scoped `a2ui:created` or `a2ui:updated` event carries the full browser-safe snapshot to
   Vanna. Reconnection receives the same snapshots in the WebSocket subscription response.
4. Vanna inserts the surface as its own timeline segment. `@a2ui/web_core/v0_9` owns protocol
   processing and state; `@a2ui/lit/v0_9` renders the trusted component catalog inside Vue.
5. A user interaction produces the standard A2UI client Action and optional data model. Vanna
   sends that envelope on its already subscribed WebSocket.
6. The daemon atomically records the first Action, wakes the authenticated Tool long poll, and
   broadcasts `a2ui:actioned`. The plugin returns structured JSON to the waiting nanobot turn.
7. If the overall user deadline is reached first, the plugin calls the authenticated cancellation
   endpoint. The daemon persists `active -> cancelled`, wakes waiters, and broadcasts
   `a2ui:cancelled`; short 204 long-poll windows alone never cancel a Surface.

```mermaid
stateDiagram-v2
    [*] --> active
    active --> actioned
    active --> cancelled
    active --> deleted
    actioned --> active: append latest instance
    cancelled --> active: append latest instance
```

`replace=true` starts a separate `active` interaction record, even when it reuses the same
`surfaceId`. The old record and its terminal state remain available to chat history; append
updates continue to target only the latest record.

Markdown and A2UI are independent channels. The agent can stream ordinary explanatory text before
or after a surface; Vanna does not parse Markdown into UI.

## WebSocket role

The connection registry is `Map<chatId, Set<WebSocket>>`. It accelerates UI updates and carries
validated A2UI Actions but is never used as durable state. Reconnection receives a durable A2UI
snapshot with the subscription response; the browser panel can use HTTP bootstrap as well. See
[WS-PROTOCOL.md](WS-PROTOCOL.md).

## Trust boundaries

Service endpoints used by the Tool Plugin are protected by an optional Bearer token. Browser
writes and WebSocket upgrades do not validate `Origin`, cross-origin pages may frame the panel,
and all API responses disable caching. These controls do not authenticate an end user:

- `chatId` is only a partition/routing key.
- browser operations may be initiated from another origin;
- browser-readable pending form endpoints do not require the service token.

Therefore remote deployments require authenticated ingress around the complete application, not
only the `/api` service endpoints.
