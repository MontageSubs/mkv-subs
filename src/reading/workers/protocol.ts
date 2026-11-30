import type { MkvSubsErrorCode } from "../../errors.js";
import type { FrameMap } from "../../matroska/blocks.js";
import type { ByteRange, FrameRead, ReadPlan } from "../readPlan.js";

export type WorkerTask =
  | { kind: "prepare"; file: Blob; plan: ReadPlan; desiredRanges: number }
  | { kind: "scan"; file: Blob; plan: ReadPlan; range: ByteRange };

export type WorkerRequest = WorkerTask | { kind: "pause"; paused: boolean };

export type WorkerReply =
  | { kind: "ready" }
  | { kind: "prepared"; indexed: FrameRead | null; ranges: ByteRange[] }
  | { kind: "progress"; completed: number }
  | { kind: "scanned"; frames: FrameMap; endOffset: number }
  | { kind: "failed"; code: MkvSubsErrorCode | null; name: string; message: string };

export const PROGRESS_INTERVAL_MS = 120;
