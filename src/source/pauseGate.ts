export class PauseGate {
  private paused = false;
  private readonly waiters = new Set<() => void>();
  private readonly listeners = new Set<(paused: boolean) => void>();

  get isPaused(): boolean {
    return this.paused;
  }

  set(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (!paused) {
      for (const release of this.waiters) release();
      this.waiters.clear();
    }
    for (const listener of this.listeners) listener(paused);
  }

  wait(signal?: AbortSignal): Promise<void> {
    if (!this.paused) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const release = (): void => {
        signal?.removeEventListener("abort", abort);
        resolve();
      };
      const abort = (): void => {
        this.waiters.delete(release);
        reject(signal!.reason);
      };
      if (signal?.aborted) return abort();
      this.waiters.add(release);
      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  subscribe(listener: (paused: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
