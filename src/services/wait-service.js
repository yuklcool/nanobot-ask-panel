export class WaitService {
  constructor(formStore) {
    this.formStore = formStore;
    this.waiters = new Map();
  }

  waitForForm(formId, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (form) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.unregister(formId, finish);
        resolve(form);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);
      let waiters = this.waiters.get(formId);
      if (!waiters) {
        waiters = new Set();
        this.waiters.set(formId, waiters);
      }
      waiters.add(finish);

      const current = this.formStore.get(formId);
      if (!current || this.formStore.isTerminal(current)) finish(current);
    });
  }

  notify(form) {
    const waiters = this.waiters.get(form.id);
    if (!waiters) return;
    for (const finish of [...waiters]) finish(form);
  }

  unregister(formId, finish) {
    const waiters = this.waiters.get(formId);
    if (!waiters) return;
    waiters.delete(finish);
    if (waiters.size === 0) this.waiters.delete(formId);
  }

  close() {
    for (const [formId, waiters] of this.waiters) {
      for (const finish of [...waiters]) finish(null);
      this.waiters.delete(formId);
    }
  }
}