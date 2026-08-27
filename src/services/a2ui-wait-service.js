export class A2uiWaitService {
  constructor(surfaceStore) {
    this.surfaceStore = surfaceStore;
    this.waiters = new Map();
  }

  waitForSurface(surfaceId, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (surface) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.unregister(surfaceId, finish);
        resolve(surface);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);
      let waiters = this.waiters.get(surfaceId);
      if (!waiters) {
        waiters = new Set();
        this.waiters.set(surfaceId, waiters);
      }
      waiters.add(finish);

      const current = this.surfaceStore.get(surfaceId);
      if (!current || this.surfaceStore.isTerminal(current)) finish(current);
    });
  }

  notify(surface) {
    const waiters = this.waiters.get(surface.id);
    if (!waiters) return;
    for (const finish of [...waiters]) finish(surface);
  }

  unregister(surfaceId, finish) {
    const waiters = this.waiters.get(surfaceId);
    if (!waiters) return;
    waiters.delete(finish);
    if (waiters.size === 0) this.waiters.delete(surfaceId);
  }

  close() {
    for (const [surfaceId, waiters] of this.waiters) {
      for (const finish of [...waiters]) finish(null);
      this.waiters.delete(surfaceId);
    }
  }
}
