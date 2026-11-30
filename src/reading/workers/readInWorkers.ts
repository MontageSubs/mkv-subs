import { MkvSubsError } from "../../errors.js";
import type { FrameMap } from "../../matroska/blocks.js";
import type { PauseGate } from "../../source/pauseGate.js";
import type { ByteRange, FrameRead, ProgressListener, ReadPlan } from "../readPlan.js";
import { mergeFrames } from "../scan.js";
import { WorkerLease } from "./pool.js";
import type { WorkerReply, WorkerTask } from "./protocol.js";

export interface WorkerReadOptions {
  concurrency: number;
  signal?: AbortSignal | undefined;
  pause?: PauseGate | undefined;
  onProgress: ProgressListener;
}

class RangeSplitRejectedError extends Error {}

const RANGES_PER_WORKER = 6;

function request<Kind extends WorkerReply["kind"]>(worker: Worker, task: WorkerTask, expected: Kind, onProgress: ProgressListener): Promise<Extract<WorkerReply, { kind: Kind }>> {
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (data.kind === expected) resolve(data as Extract<WorkerReply, { kind: Kind }>);
      else if (data.kind === "progress") onProgress(data.completed);
      else if (data.kind === "failed") {
        reject(data.code ? new MkvSubsError(data.code, data.message) : Object.assign(new Error(data.message), { name: data.name }));
      }
    };
    worker.postMessage(task);
  });
}

async function scanRanges(workers: readonly Worker[], file: Blob, plan: ReadPlan, ranges: readonly ByteRange[], onProgress: ProgressListener): Promise<FrameMap> {
  const totalBytes = Math.max(1, ranges.reduce((sum, range) => sum + range.end - range.start, 0));
  const scanned = new Array<number>(ranges.length).fill(0);
  const parts = new Array<FrameMap>(ranges.length);
  let nextRange = 0;
  const report = (taskId: number, scannedBytes: number): void => {
    scanned[taskId] = scannedBytes;
    onProgress(scanned.reduce((sum, bytes) => sum + bytes, 0) / totalBytes);
  };
  await Promise.all(workers.map(async (worker) => {
    for (let taskId = nextRange++; taskId < ranges.length; taskId = nextRange++) {
      const range = ranges[taskId]!;
      const { frames, endOffset } = await request(worker, { kind: "scan", file, plan, range }, "scanned", (scannedBytes) => report(taskId, scannedBytes));
      if (taskId < ranges.length - 1 && endOffset !== range.end) throw new RangeSplitRejectedError();
      parts[taskId] = frames;
      report(taskId, range.end - range.start);
    }
  }));
  return mergeFrames(parts);
}

async function readWithLease(lease: WorkerLease, file: Blob, plan: ReadPlan, concurrency: number, onProgress: ProgressListener): Promise<FrameRead> {
  const first = await lease.acquire();
  const desiredRanges = concurrency > 1 ? concurrency * RANGES_PER_WORKER : 1;
  const { indexed, ranges } = await request(first, { kind: "prepare", file, plan, desiredRanges }, "prepared", onProgress);
  if (indexed) return indexed;
  const extraWorkers = Math.max(0, Math.min(concurrency, ranges.length) - 1);
  const workers = [first, ...await Promise.all(Array.from({ length: extraWorkers }, () => lease.acquire()))];
  try {
    return { frames: await scanRanges(workers, file, plan, ranges, onProgress), method: "scan" };
  } catch (error) {
    if (ranges.length > 1 && error instanceof MkvSubsError) throw new RangeSplitRejectedError();
    throw error;
  }
}

async function runLeased(file: Blob, plan: ReadPlan, options: WorkerReadOptions): Promise<FrameRead> {
  let fail: (error: unknown) => void = () => undefined;
  const failure = new Promise<never>((_, reject) => { fail = reject; });
  const abort = (): void => fail(options.signal!.reason);
  options.signal?.throwIfAborted();
  options.signal?.addEventListener("abort", abort, { once: true });
  const lease = new WorkerLease(options.pause, (error) => fail(error));
  let completed = false;
  try {
    const result = await Promise.race([readWithLease(lease, file, plan, options.concurrency, options.onProgress), failure]);
    completed = true;
    return result;
  } finally {
    options.signal?.removeEventListener("abort", abort);
    lease.close(completed);
  }
}

export async function readInWorkers(file: Blob, plan: ReadPlan, options: WorkerReadOptions): Promise<FrameRead> {
  try {
    return await runLeased(file, plan, options);
  } catch (error) {
    if (!(error instanceof RangeSplitRejectedError)) throw error;
    return runLeased(file, plan, { ...options, concurrency: 1 });
  }
}
