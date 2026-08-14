# Deployment

## Local-only process

The default configuration binds to loopback and persists under `./data`:

```bash
npm ci --omit=dev
export ASK_PANEL_SERVICE_TOKEN="$(openssl rand -hex 32)"
npm start
```

Run nanobot with `ASK_PANEL_URL=http://127.0.0.1:13391/api` and the same service token.

## systemd example

The daemon does not load `.env` automatically. A process manager can load it as an environment
file. For example, `/etc/systemd/system/nanobot-ask-panel.service`:

```ini
[Unit]
Description=nanobot Ask Panel
After=network.target

[Service]
Type=simple
User=nanobot
Group=nanobot
WorkingDirectory=/opt/nanobot-ask-panel
EnvironmentFile=/etc/nanobot/ask-panel.env
ExecStart=/usr/bin/node /opt/nanobot-ask-panel/src/index.js
Restart=on-failure
RestartSec=2

[Install]
WantedBy=multi-user.target
```

Example `/etc/nanobot/ask-panel.env`:

```dotenv
ASK_PANEL_HOST=127.0.0.1
ASK_PANEL_PORT=13391
ASK_PANEL_DB=/var/lib/nanobot-ask-panel/ask-panel.db
ASK_PANEL_UPLOAD_DIR=/var/lib/nanobot-ask-panel/uploads
ASK_PANEL_SERVICE_TOKEN=replace-with-a-long-random-token
```

Create the data directory with ownership matching the service user. Keep the environment file
readable only by administrators and the service account.

## Nginx subpath

The browser uses relative static, API, and WebSocket URLs, so it can be mounted under
`/ask-panel/`. Define this map once in the Nginx `http` block:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    '' close;
}
```

Then add these locations to the authenticated TLS virtual host:

```nginx
location = /ask-panel/ws {
    proxy_pass http://127.0.0.1:13391/ws;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}

location /ask-panel/ {
    proxy_pass http://127.0.0.1:13391/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 100m;
}
```

Configure the plugin with the externally reachable API root when nanobot is not on the same host:

```bash
export ASK_PANEL_URL=https://example.com/ask-panel/api
```

Open a chat panel at:

```text
https://example.com/ask-panel/?chatId=<url-encoded-chat-id>
```

The locations above must be inside an authenticated site or protected with an ingress access
policy. Protect the complete `/ask-panel/` prefix, including static files, browser reads, writes,
and WebSocket. The built-in Bearer token protects service calls but is deliberately not exposed to
browser JavaScript.

## Data and backup

Persist both the SQLite database and upload directory. A form answer may reference an absolute
`diskPath`, so keep paths stable across restarts and ensure any nanobot-side file tools can access
that path. For separate hosts, use shared storage or add an authenticated file-transfer layer;
metadata alone does not transfer file contents.

SQLite uses WAL mode. For live backup, use a SQLite-aware backup command or stop the daemon before
copying the database. Do not copy only `ask-panel.db` while active and ignore its `-wal` file.

## Operational checks

- `GET /api/health` returns `{"ok":true}`.
- Startup warns when `ASK_PANEL_SERVICE_TOKEN` is empty.
- SIGINT and SIGTERM stop HTTP/WebSocket listeners and close SQLite cleanly.
- Application logs include form ID, chat ID, turn ID, status, and WebSocket delivery count. Treat
  these identifiers as operational metadata in log retention policy.