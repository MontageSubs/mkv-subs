import type { FrameMap } from "../matroska/blocks.js";
import type { SegmentLayout } from "../matroska/layout.js";
import type { ExtractionMethod, ExtractionMode } from "../types.js";

export interface ReadPlan {
  layout: SegmentLayout;
  wantedTracks: Map<number, number | null>;
  trackUids: Map<number, string | null>;
  mode: ExtractionMode;
}

export interface ByteRange {
  start: number;
  end: number;
}

export interface FrameRead {
  frames: FrameMap;
  method: ExtractionMethod;
}

export type ProgressListener = (fraction: number) => void;
