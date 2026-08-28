# nanobot Ask Panel

A persistent Human-in-the-Loop interaction daemon and browser panel for nanobot 0.3.x.
nanobot can create structured question forms, wait without losing state, and consume notes or
attachments sent through the panel. It can also publish durable A2UI v0.9.1 surfaces and receive
standard Actions from an embedded renderer. Forms, A2UI streams, terminal results, queue items,
and file metadata are stored in SQLite so a daemon restart does not lose an active interaction.

This is the daemon/UI half of a two-project integration. Install the separate
[nanobot AskPanel Tool Plugin](https://github.com/yuklcool/nanobot-ask-panel-plugin) into
nanobot to expose `get_panel_queue` and `render_a2ui`. The daemon's older structured-form API is
retained for compatibility, but plugin 0.2.0 no longer registers `ask_user_questions`.

## Upstream baseline

This project is adapted from [dlerhetal/ask-panel-mcp](https://github.com/dlerhetal/ask-panel-mcp)
at commit `73954cc06dafc97c891f4f180baf6981a89e8fd9`.

The adaptation replaces the MCP stdio, process-local state, SSE, random port, and browser
auto-open flow with:

- a fixed HTTP daemon boundary for a native nanobot Tool Plugin;
- SQLite/WAL persistence and atomic state transitions;
- short long-poll requests for Tool completion;
- bidirectional WebSocket events and A2UI Actions scoped by nanobot `chatId`;
- configurable Bearer authentication for service-to-service APIs;
- security headers for the browser surface without cross-origin or framing restrictions.

The original MIT license is retained in [LICENSE](LICENSE).

## Requirements

- Node.js 20, 22, 23, 24, 25, or 26
- npm
- the nanobot AskPanel Tool Plugin for nanobot integration

## Quick start

```bash
npm ci
export ASK_PANEL_SERVICE_TOKEN="$(openssl rand -hex 32)"
npm start
```

The default listener is `http://127.0.0.1:13391`. Check it with:

```bash
curl http://127.0.0.1:13391/api/health
```

Open the panel with the exact active nanobot chat ID, URL-encoded as needed:

```text
http://127.0.0.1:13391/?chatId=<nanobot-chat-id>
```

Configure the nanobot process with the same token:

```bash
export ASK_PANEL_URL=http://127.0.0.1:13391/api
export ASK_PANEL_SERVICE_TOKEN="$ASK_PANEL_SERVICE_TOKEN"
```

The daemon reads environment variables from its process. It does not automatically load a
`.env` file. To use the supplied reference file locally:

```bash
cp .env.example .env
# Edit ASK_PANEL_SERVICE_TOKEN before sourcing it.
set -a
. ./.env
set +a
npm start
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `ASK_PANEL_HOST` | `127.0.0.1` | Listener address |
| `ASK_PANEL_PORT` | `13391` | Fixed listener port |
| `ASK_PANEL_DATA_DIR` | `./data` | Default parent for the database and uploads |
| `ASK_PANEL_DB` | `<data-dir>/ask-panel.db` | SQLite database path |
| `ASK_PANEL_UPLOAD_DIR` | `<data-dir>/uploads` | Persistent upload directory |
| `ASK_PANEL_FORM_TIMEOUT` | `1800` | Seconds before a pending form expires |
| `ASK_PANEL_WAIT_TIMEOUT` | `25` | Maximum duration of one long-poll request |
| `ASK_PANEL_EXPIRY_SCAN_INTERVAL` | `30` | Form expiry scan interval in seconds |
| `ASK_PANEL_MAX_UPLOAD_BYTES` | `104857600` | Maximum bytes per uploaded file |
| `ASK_PANEL_SERVICE_TOKEN` | empty | Bearer token for plugin-facing service APIs |

All numeric settings must be positive. Leaving `ASK_PANEL_SERVICE_TOKEN` empty disables service
API authentication and emits a startup warning.

## Runtime behavior

- Supported fields: `text`, `textarea`, `select`, `multiselect`, `number`, `date`, and `file`.
- A form moves once from `pending` to `answered`, `cancelled`, or `expired`.
- Multiple browser tabs may subscribe to one chat; events are never broadcast to another chat.
- Browser bootstrap restores pending forms after reconnect or daemon restart.
- WebSocket subscription restores durable A2UI surfaces; HTTP bootstrap returns the same surface
  snapshots for browser clients.
- A2UI is restricted to protocol v0.9/v0.9.1 and the official trusted Basic Catalog; raw HTML is
  never accepted.
- An A2UI interaction moves from `active` to `actioned`, `cancelled`, or `deleted`. Append updates
  target the latest record; `replace=true` starts a new record and preserves previous history.
- A short HTTP wait timeout does not change Surface state. The Tool Plugin owns the overall user
  deadline and calls the authenticated cancellation endpoint when the user does not click.
- Queue consumption is isolated by chat and atomic; each item is returned at most once.
- WebSocket carries notifications and structured A2UI Actions. SQLite remains the source of truth.
- Uploaded files stay on the daemon filesystem; Tool results contain metadata and `diskPath`.

## Security boundary

`chatId` is a routing key, not proof of user identity. A client that knows a chat ID can request
that chat's browser-visible pending forms. Browser answer, cancel, queue, and WebSocket operations
do not validate the `Origin` header, and the panel may be embedded by cross-origin pages. Plugin-facing
operations continue to use the configured Bearer token.

Keep a local-only deployment on loopback. For shared or remote deployment, put the entire panel
behind authenticated TLS ingress and restrict direct access to the daemon port. Do not expose this
service directly to the public internet based only on `chatId`.

## Documentation

- [Architecture and state model](docs/ARCHITECTURE.md)
- [REST API](docs/API.md)
- [WebSocket protocol](docs/WS-PROTOCOL.md)
- [Deployment and Nginx](docs/DEPLOY.md)
- [Testing](docs/TEST.md)
- [修改与运维交接](docs/HANDOFF.zh-CN.md)

## Development

```bash
npm test
npm audit --omit=dev
npm pack --dry-run
```

## License

MIT. See [LICENSE](LICENSE).
