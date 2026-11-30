import { MkvSubsError } from "../errors.js";
import { FrameMap, isBlockElement, readBlockElement } from "../matroska/blocks.js";
import { CueIndex, parseCueIndex } from "../matroska/cueIndex.js";
import { readHeaderAt, readUnsigned, UNKNOWN_SIZE } from "../matroska/ebml.js";
import { CLUSTER_ID, CLUSTER_TIMECODE_ID, CUES_ID, TAGS_ID } from "../matroska/elementIds.js";
import { readElementBody } from "../matroska/layout.js";
import { parseFrameCountsByTrackUid } from "../matroska/trackStatistics.js";
import type { FileWindow } from "../source/fileWindow.js";
import type { FrameRead, ProgressListener, ReadPlan } from "./readPlan.js";
import { blockContextOf, scanRange } from "./scan.js";

const MAX_CUES_BYTES = 64 * 1024 * 1024;
const MAX_TAGS_BYTES = 8 * 1024 * 1024;
const MAX_TIMECODE_SEARCH_CHILDREN = 4;
const READ_LANES = 8;
const SAMPLED_CLUSTERS = 24;

async function readClusterOrigin(window: FileWindow, offset: number): Promise<{ bodyStart: number; ticks: number } | null> {
  const header = await readHeaderAt(window, offset);
  if (!header || header.id !== CLUSTER_ID) return null;
  const bodyStart = offset + header.headerLength;
  let position = bodyStart;
  for (let child = 0; child < MAX_TIMECODE_SEARCH_CHILDREN; child++) {
    const childHeader = await readHeaderAt(window, position);
    if (!childHeader || childHeader.size === UNKNOWN_SIZE) return null;
    const childStart = position + childHeader.headerLength;
    if (childHeader.id === CLUSTER_TIMECODE_ID) return { bodyStart, ticks: readUnsigned(await window.readExact(childStart, childHeader.size)) };
    position = childStart + childHeader.size;
  }
  return null;
}

async function readReferencedBlocks(window: FileWindow, plan: ReadPlan, clusterPosition: number, references: ReadonlyMap<number, number>, frames: FrameMap): Promise<boolean> {
  const origin = await readClusterOrigin(window, plan.layout.segmentStart + clusterPosition);
  if (!origin) return false;
  const context = blockContextOf(window, plan);
  for (const [relativePosition, track] of references) {
    const offset = origin.bodyStart + relativePosition;
    const header = await readHeaderAt(window, offset);
    if (!header || header.size === UNKNOWN_SIZE || !isBlockElement(header.id)) return false;
    if (await readBlockElement(context, header, offset, origin.ticks, frames) !== track) return false;
  }
  return true;
}

async function readDeclaredFrameCounts(window: FileWindow, plan: ReadPlan): Promise<Map<number, number> | null> {
  if (plan.layout.tagsOffset === null) return null;
  const body = await readElementBody(window, plan.layout.tagsOffset, TAGS_ID, MAX_TAGS_BYTES);
  if (!body) return null;
  const byUid = parseFrameCountsByTrackUid(body);
  const declared = new Map<number, number>();
  for (const [track, uid] of plan.trackUids) {
    const frames = uid === null ? undefined : byUid.get(uid);
    if (frames === undefined) return null;
    declared.set(track, frames);
  }
  return declared;
}

function spreadSample<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  return Array.from({ length: count }, (_, index) => items[Math.floor((index * (items.length - 1)) / (count - 1))]!);
}

async function sampledClustersMatch(window: FileWindow, plan: ReadPlan, index: CueIndex): Promise<boolean> {
  const checks = spreadSample(index.clusterPositions, SAMPLED_CLUSTERS).map(async (clusterPosition) => {
    const start = plan.layout.segmentStart + clusterPosition;
    const { frames } = await scanRange(window.fork(), plan, { start, end: start + 1 });
    const blockCount = new Set([...frames.values()].flat().map(({ position }) => position)).size;
    return blockCount === (index.referencesByCluster.get(clusterPosition)?.size ?? 0);
  });
  return (await Promise.all(checks)).every(Boolean);
}

async function readAllReferences(window: FileWindow, plan: ReadPlan, index: CueIndex, onProgress: ProgressListener): Promise<FrameMap | null> {
  const queue = [...index.referencesByCluster];
  const frames: FrameMap = new Map();
  const total = queue.length;
  let completed = 0;
  let intact = true;
  const lane = async (): Promise<void> => {
    const laneWindow = window.fork();
    try {
      for (let entry = queue.shift(); entry && intact; entry = queue.shift()) {
        if (!await readReferencedBlocks(laneWindow, plan, entry[0], entry[1], frames)) intact = false;
        else onProgress(++completed / total);
      }
    } catch (error) {
      intact = false;
      throw error;
    }
  };
  const outcomes = await Promise.allSettled(Array.from({ length: Math.min(READ_LANES, total) }, lane));
  const failure = outcomes.find((outcome) => outcome.status === "rejected");
  if (failure) throw failure.reason;
  if (!intact) return null;
  for (const list of frames.values()) list.sort((a, b) => a.position - b.position);
  return frames;
}

function countReferences(index: CueIndex): Map<number, number> {
  const counts = new Map<number, number>();
  for (const references of index.referencesByCluster.values()) {
    for (const track of references.values()) counts.set(track, (counts.get(track) ?? 0) + 1);
  }
  return counts;
}

const matchesDeclared = (declared: ReadonlyMap<number, number>, countOf: (track: number) => number | undefined): boolean =>
  [...declared].every(([track, expected]) => (countOf(track) ?? 0) === expected);

async function attemptIndexedRead(window: FileWindow, plan: ReadPlan, onProgress: ProgressListener): Promise<FrameRead | null> {
  const { cuesOffset } = plan.layout;
  if (cuesOffset === null) return null;
  const declared = await readDeclaredFrameCounts(window, plan);
  if (!declared && plan.mode !== "sampled") return null;
  const body = await readElementBody(window, cuesOffset, CUES_ID, MAX_CUES_BYTES);
  if (!body) return null;
  const index = parseCueIndex(body, plan.wantedTracks);
  if (index.hasUnpositionedWantedCue || !index.referencesByCluster.size) return null;
  if (declared) {
    const referenced = countReferences(index);
    if (!matchesDeclared(declared, (track) => referenced.get(track))) return null;
  } else if (!await sampledClustersMatch(window, plan, index)) return null;
  const frames = await readAllReferences(window, plan, index, onProgress);
  if (!frames) return null;
  if (!declared) return { frames, method: "sampled-index" };
  return matchesDeclared(declared, (track) => frames.get(track)?.length) ? { frames, method: "index" } : null;
}

export async function readViaIndex(window: FileWindow, plan: ReadPlan, onProgress: ProgressListener): Promise<FrameRead | null> {
  if (plan.mode === "scan" || plan.layout.isTruncated) return null;
  try {
    return await attemptIndexedRead(window, plan, onProgress);
  } catch (error) {
    if (error instanceof MkvSubsError) return null;
    throw error;
  }
}
