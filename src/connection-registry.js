export class ConnectionRegistry {
  constructor() {
    this.connections = new Map();
    this.subscriptions = new WeakMap();
  }

  subscribe(chatId, socket) {
    this.unsubscribe(socket);

    let sockets = this.connections.get(chatId);
    if (!sockets) {
      sockets = new Set();
      this.connections.set(chatId, sockets);
    }
    sockets.add(socket);
    this.subscriptions.set(socket, chatId);
  }

  unsubscribe(socket) {
    const chatId = this.subscriptions.get(socket);
    if (!chatId) return;

    const sockets = this.connections.get(chatId);
    sockets?.delete(socket);
    if (sockets?.size === 0) this.connections.delete(chatId);
    this.subscriptions.delete(socket);
  }

  sendToChat(chatId, event) {
    const sockets = this.connections.get(chatId);
    if (!sockets) return 0;

    const payload = JSON.stringify(event);
    let delivered = 0;
    for (const socket of sockets) {
      if (socket.readyState !== 1) continue;
      try {
        socket.send(payload);
        delivered += 1;
      } catch {
        this.unsubscribe(socket);
      }
    }
    return delivered;
  }

  count(chatId) {
    return this.connections.get(chatId)?.size || 0;
  }

  countForSocket(socket) {
    return this.subscriptions.has(socket) ? 1 : 0;
  }
}