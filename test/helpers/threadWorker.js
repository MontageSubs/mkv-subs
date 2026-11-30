import { Worker as Thread } from "node:worker_threads";

const BOOTSTRAP = `
import { parentPort, workerData } from "node:worker_threads";
globalThis.postMessage = (message, transfer) => parentPort.postMessage(message, transfer);
await import(workerData);
parentPort.on("message", (data) => globalThis.onmessage({ data }));
`;

export function installThreadWorker() {
  const running = new Set();
  const state = { started: 0, terminateAll: () => Promise.all([...running].map((thread) => thread.terminate())) };
  globalThis.Worker = class {
    constructor(url) {
      state.started++;
      this.thread = new Thread(new URL(`data:text/javascript,${encodeURIComponent(BOOTSTRAP)}`), { workerData: url.href });
      this.thread.on("message", (data) => this.onmessage?.({ data }));
      this.thread.on("error", (error) => this.onerror?.(error));
      running.add(this.thread);
    }

    postMessage(message) {
      this.thread.postMessage(message);
    }

    terminate() {
      running.delete(this.thread);
      this.thread.terminate();
    }
  };
  return state;
}
