# Testing

## Automated suite

Install exact dependencies and run all Node.js tests:

```bash
npm ci
npm test
```

The suite covers:

- form persistence and one-time terminal transitions;
- field, answer, number, date, and file validation;
- optional empty answers and server-side file `accept` checks;
- authenticated service endpoints and cross-origin browser writes;
- cross-origin WebSocket upgrades;
- chat-scoped WebSocket delivery and bootstrap recovery;
- race-safe long-poll completion;
- atomic chat-isolated queue consumption;
- pending forms, terminal results, and queue recovery after a full runtime restart.

Run a focused test file while changing one layer:

```bash
node --test test/form-store.test.js
node --test test/form-service.test.js
node --test test/queue-service.test.js
node --test test/http-websocket.test.js
```

## Package and dependency checks

```bash
npm audit --omit=dev
npm pack --dry-run
```

The dry run should include `public/`, `src/`, `docs/`, `README.md`, and `LICENSE`, and must not
include runtime `data/`, uploads, logs, or `node_modules/`.

## Integration check with nanobot

1. Start this daemon with a non-empty service token.
2. Install the Python Tool Plugin into the exact environment that runs nanobot.
3. Give the plugin the daemon API URL and matching token.
4. Enter two distinct nanobot `RequestContext` values and invoke `render_a2ui` concurrently.
5. Subscribe each Vanna chat, click the A2UI buttons in reverse order, and leave a third Surface
   untouched until its configured deadline.
6. Confirm each Tool receives only its own Action, the untouched Tool receives `timed_out`, and
   persisted routing retains the correct turn ID.
7. Enqueue one note in each panel and invoke `get_panel_queue` in each context.
8. Confirm each context consumes only its own note and a second call reports an empty queue.

For restart recovery, stop the daemon while a form is pending, start it again with the same
database and upload paths, and then answer the recovered browser form. The plugin's wait loop
should resume and return the persisted terminal result.
