import { corrupt } from "../errors.js";
import { appendFrames, BlockContext, FrameMap, isBlockElement, readBlockElement, readChildHeader } from "../matroska/blocks.js";
import { readUnsigned, UNKNOWN_SIZE } from "../matroska/ebml.js";
import { CLUSTER_ID, CLUSTER_TIMECODE_ID, LEVEL_ONE_IDS } from "../matroska/elementIds.js";
import type { FileWindow } from "../source/fileWindow.js";
import type { ByteRange, ReadPlan } from "./readPlan.js";

export interface RangeScan {
  frames: FrameMap;
  endOffset: number;
}

export const blockContextOf = (window: FileWindow, plan: ReadPlan): BlockContext => ({
  window,
  wantedTracks: plan.wantedTracks,
  nanosecondsPerTick: plan.layout.nanosecondsPerTick,
});

async function scanCluster(context: BlockContext, bodyStart: number, size: number, segmentEnd: number, frames: FrameMap): Promise<number> {
  const isUnsized = size === UNKNOWN_SIZE;
  const limit = isUnsized ? segmentEnd : bodyStart + size;
  let position = bodyStart;
  let clusterTicks = 0;
  while (position < limit) {
    const header = await readChildHeader(context.window, position, limit);
    if (isUnsized && LEVEL_ONE_IDS.has(header.id)) return position;
    if (header.size === UNKNOWN_SIZE) throw corrupt("Unsized element inside a cluster", position);
    const childStart = position + header.headerLength;
    if (header.id === CLUSTER_TIMECODE_ID) clusterTicks = readUnsigned(await context.window.readExact(childStart, header.size));
    else if (isBlockElement(header.id)) await readBlockElement(context, header, position, clusterTicks, frames);
    position = childStart + header.size;
  }
  return position;
}

export async function scanRange(window: FileWindow, plan: ReadPlan, range: ByteRange, onAdvance?: (scannedBytes: number) => void): Promise<RangeScan> {
  const context = blockContextOf(window, plan);
  const { segmentEnd } = plan.layout;
  const frames: FrameMap = new Map();
  let position = range.start;
  while (position < range.end) {
    const header = await readChildHeader(window, position, segmentEnd);
    const bodyStart = position + header.headerLength;
    if (header.id === CLUSTER_ID) position = await scanCluster(context, bodyStart, header.size, segmentEnd, frames);
    else if (header.size === UNKNOWN_SIZE) throw corrupt("Unsized element in segment", position);
    else position = bodyStart + header.size;
    onAdvance?.(Math.min(position, range.end) - range.start);
  }
  return { frames, endOffset: position };
}

export function mergeFrames(parts: readonly FrameMap[]): FrameMap {
  const merged: FrameMap = new Map();
  for (const part of parts) for (const [track, frames] of part) appendFrames(merged, track, frames);
  return merged;
}
