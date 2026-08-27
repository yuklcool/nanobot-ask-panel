import { WebSocketServer } from 'ws';
import { toClientA2uiSurface } from './services/a2ui-service.js';

function validChatId(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 256;
}

function send(socket, event, data = {}) {
  if (socket.readyState === 1) socket.send(JSON.stringify({ event, data }));
}

export function attachWebSocketServer(
  server,
  connections,
  { a2uiService, logger = console } = {},
) {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    if (!request.headers.host) {
      socket.destroy();
      return;
    }
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit('connection', webSocket, request);
    });
  });

  webSocketServer.on('connection', (socket) => {
    socket.isAlive = true;
    let subscribedChatId = '';
    send(socket, 'connected', { subscribed: false });

    const subscribeTimer = setTimeout(() => {
      if (!connections.countForSocket(socket)) socket.close(1008, 'subscription required');
    }, 10_000);

    socket.on('pong', () => {
      socket.isAlive = true;
    });
    socket.on('message', (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        send(socket, 'error', { code: 'invalid_json', message: 'message must be valid JSON' });
        return;
      }

      if (message?.type === 'subscribe') {
        if (!validChatId(message.chatId)) {
          send(socket, 'error', { code: 'invalid_subscription', message: 'valid chatId is required' });
          return;
        }
        clearTimeout(subscribeTimer);
        subscribedChatId = message.chatId.trim();
        connections.subscribe(subscribedChatId, socket);
        const surfaces = a2uiService
          ? a2uiService.listVisible(subscribedChatId).map(toClientA2uiSurface)
          : [];
        send(socket, 'subscribed', { chatId: subscribedChatId, surfaces });
        return;
      }

      if (message?.type === 'a2ui_action') {
        if (!subscribedChatId || !a2uiService) {
          send(socket, 'error', { code: 'subscription_required', message: 'subscribe before sending actions' });
          return;
        }
        try {
          const surface = a2uiService.get(message.id);
          if (surface.routing.chatId !== subscribedChatId) {
            send(socket, 'error', { code: 'a2ui_chat_mismatch', message: 'surface does not belong to this chat' });
            return;
          }
          a2uiService.action(surface.id, message.envelope);
        } catch (error) {
          send(socket, 'error', {
            code: error?.code || 'invalid_a2ui_action',
            message: error?.message || 'A2UI action failed',
          });
        }
        return;
      }

      send(socket, 'error', { code: 'unsupported_message', message: 'unsupported websocket message type' });
    });
    socket.on('close', () => {
      clearTimeout(subscribeTimer);
      connections.unsubscribe(socket);
    });
    socket.on('error', (error) => {
      logger.warn('[ask-panel] websocket error:', error.message);
    });
  });

  const heartbeat = setInterval(() => {
    for (const socket of webSocketServer.clients) {
      if (!socket.isAlive) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 30_000);
  heartbeat.unref();

  return {
    server: webSocketServer,
    close() {
      clearInterval(heartbeat);
      for (const socket of webSocketServer.clients) socket.terminate();
      webSocketServer.close();
    },
  };
}
