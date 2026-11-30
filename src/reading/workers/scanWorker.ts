import { MkvSubsError } from "../../errors.js";
import type { FrameMap } from "../../matroska/blocks.js";
import { blobSource } from "../../source/byteSource.js";
import { FileWindow } from "../../source/fileWindow.js";
import { PauseGate } from "../../source/pauseGate.js";
import { readViaIndex } from "../indexedRead.js";
import { planRanges } from "../rangePlan.js";
import type { ProgressListener } from "../readPlan.js";
import { scanRange } from "../scan.js";
import { PROGRESS_INTERVAL_MS, WorkerReply, WorkerRequest, WorkerTask } from "./protocol.js";

const scope = globalThis as unknown as {
  postMessage(message: WorkerReply, transfer: ArrayBufferLike[]): void;
  onmessage: (event: MessageEvent<WorkerRequest>) => void;
};
const pause = new PauseGate();

function reply(message: WorkerReply, frames?: FrameMap): void {
  const buffers = new Set<ArrayBufferLike>();
  for (const list of frames?.values() ?? []) {
    for (const { data, addition } of list) {
      buffers.add(data.buffer);
      if (addition) buffers.add(addition.buffer);
    }
  }
  scope.postMessage(message, [...buffers]);
}

function throttledProgress(): ProgressListener {
  let lastReportAt = 0;
  return (completed) => {
    const now = performance.now();
    if (now - lastReportAt < PROGRESS_INTERVAL_MS) return;
    lastReportAt = now;
    reply({ kind: "progress", completed });
  };
}

async function run(task: WorkerTask): Promise<void> {
  const window = new FileWindow(blobSource(task.file), { pause });
  if (task.kind === "prepare") {
    const indexed = await readViaIndex(window, task.plan, throttledProgress());
    const ranges = indexed ? [] : await planRanges(window, task.plan.layout, task.desiredRanges);
    reply({ kind: "prepared", indexed, ranges }, indexed?.frames);
    return;
  }
  const { frames, endOffset } = await scanRange(window, task.plan, task.range, throttledProgress());
  reply({ kind: "scanned", frames, endOffset }, frames);
}

scope.onmessage = async ({ data }) => {
  if (data.kind === "pause") {
    pause.set(data.paused);
    return;
  }
  try {
    await run(data);
  } catch (error) {
    const { name, message } = error instanceof Error ? error : new Error(String(error));
    reply({ kind: "failed", code: error instanceof MkvSubsError ? error.code : null, name, message });
  }
};

reply({ kind: "ready" });
