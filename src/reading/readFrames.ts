import { blobSource, ByteSource } from "../source/byteSource.js";
import { FileWindow } from "../source/fileWindow.js";
import type { ExtractOptions } from "../types.js";
import { readViaIndex } from "./indexedRead.js";
import type { FrameRead, ProgressListener, ReadPlan } from "./readPlan.js";
import { scanRange } from "./scan.js";
import { canUseWorkers, WorkerLease, WorkerUnavailableError } from "./workers/pool.js";
import { readInWorkers } from "./workers/readInWorkers.js";

const MAX_WORKERS = 6;
const LOW_MEMORY_GB = 2;

function defaultWorkerCount(): number {
  const { hardwareConcurrency = 2, deviceMemory } = (globalThis.navigator ?? {}) as Navigator & { deviceMemory?: number };
  const lowMemory = deviceMemory !== undefined && deviceMemory <= LOW_MEMORY_GB;
  return Math.max(1, Math.min(lowMemory ? 1 : MAX_WORKERS, hardwareConcurrency - 1));
}

export async function warmUpWorkers(): Promise<void> {
  if (!canUseWorkers()) return;
  const lease = new WorkerLease(undefined, () => undefined);
  try {
    await lease.acquire();
  } catch (error) {
    if (!(error instanceof WorkerUnavailableError)) throw error;
  } finally {
    lease.close(true);
  }
}

async function readInThread(window: FileWindow, plan: ReadPlan, onProgress: ProgressListener): Promise<FrameRead> {
  const indexed = await readViaIndex(window, plan, onProgress);
  if (indexed) return indexed;
  const range = { start: plan.layout.clusterStart, end: plan.layout.segmentEnd };
  const { frames } = await scanRange(window, plan, range, (scannedBytes) => onProgress(scannedBytes / (range.end - range.start)));
  return { frames, method: "scan" };
}

export async function readFrames(input: Blob | ByteSource, plan: ReadPlan, options: ExtractOptions, onProgress: ProgressListener): Promise<FrameRead> {
  const { signal, pause, workers = defaultWorkerCount() } = options;
  if (input instanceof Blob && workers > 0 && canUseWorkers()) {
    try {
      return await readInWorkers(input, plan, { concurrency: workers, signal, pause, onProgress });
    } catch (error) {
      if (!(error instanceof WorkerUnavailableError)) throw error;
    }
  }
  const source = input instanceof Blob ? blobSource(input) : input;
  return readInThread(new FileWindow(source, { signal, pause }), plan, onProgress);
}
