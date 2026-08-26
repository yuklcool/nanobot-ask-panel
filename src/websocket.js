import { WebSocketServer } from 'ws';

function validChatId(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 256;
}

function send(socket, event, data = {}) {
  if (socket.readyState === 1) socket.send(JSON.stringify({ event, data }));
}

export function attachWebSocketServer(server, connections, { logger = console } = {}) {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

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

      if (message?.type !== 'subscribe' || !validChatId(message.chatId)) {
        send(socket, 'error', { code: 'invalid_subscription', message: 'valid chatId is required' });
        return;
      }
      clearTimeout(subscribeTimer);
      const chatId = message.chatId.trim();
      connections.subscribe(chatId, socket);
      send(socket, 'subscribed', { chatId });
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