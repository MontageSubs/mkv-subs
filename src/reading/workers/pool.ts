import type { PauseGate } from "../../source/pauseGate.js";
import type { WorkerReply, WorkerRequest } from "./protocol.js";

export class WorkerUnavailableError extends Error {}

const STARTUP_TIMEOUT_MS = 4000;
const IDLE_TERMINATE_MS = 45_000;

const idleWorkers: Worker[] = [];
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let isWorkerScriptRejected = false;

export const canUseWorkers = (): boolean => typeof Worker !== "undefined" && !isWorkerScriptRejected;

function startWorker(): Promise<Worker> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./scanWorker.js", import.meta.url), { type: "module" });
    } catch (error) {
      isWorkerScriptRejected = true;
      reject(new WorkerUnavailableError("Worker could not be created", { cause: error }));
      return;
    }
    const fail = (): void => {
      clearTimeout(timer);
      worker.terminate();
      reject(new WorkerUnavailableError("Worker did not start"));
    };
    const timer = setTimeout(fail, STARTUP_TIMEOUT_MS);
    worker.onerror = () => {
      isWorkerScriptRejected = true;
      fail();
    };
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (data.kind !== "ready") return;
      clearTimeout(timer);
      worker.onerror = null;
      worker.onmessage = null;
      resolve(worker);
    };
  });
}

function scheduleIdleShutdown(): void {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    for (const worker of idleWorkers.splice(0)) worker.terminate();
  }, IDLE_TERMINATE_MS);
}

const pauseRequest = (paused: boolean): WorkerRequest => ({ kind: "pause", paused });

export class WorkerLease {
  private readonly held: Worker[] = [];
  private readonly unsubscribe: (() => void) | undefined;
  private isClosed = false;

  constructor(private readonly gate: PauseGate | undefined, private readonly onFailure: (error: Error) => void) {
    clearTimeout(idleTimer);
    this.unsubscribe = gate?.subscribe((paused) => {
      for (const worker of this.held) worker.postMessage(pauseRequest(paused));
    });
  }

  async acquire(): Promise<Worker> {
    const worker = idleWorkers.pop() ?? await startWorker();
    if (this.isClosed) {
      worker.terminate();
      throw new WorkerUnavailableError("Worker lease is closed");
    }
    worker.onerror = () => this.onFailure(new WorkerUnavailableError("Worker crashed"));
    if (this.gate?.isPaused) worker.postMessage(pauseRequest(true));
    this.held.push(worker);
    return worker;
  }

  close(reusable: boolean): void {
    this.isClosed = true;
    this.unsubscribe?.();
    for (const worker of this.held.splice(0)) {
      worker.onerror = null;
      worker.onmessage = null;
      if (reusable) {
        worker.postMessage(pauseRequest(false));
        idleWorkers.push(worker);
      } else worker.terminate();
    }
    if (idleWorkers.length) scheduleIdleShutdown();
  }
}
