import { corrupt } from "../errors.js";
import type { FileWindow } from "../source/fileWindow.js";
import { childElements, ElementHeader, readHeaderAt, readUnsigned, readVint, UNKNOWN_SIZE } from "./ebml.js";
import {
  BLOCK_ADD_ID_ID, BLOCK_ADDITIONAL_ID, BLOCK_ADDITIONS_ID, BLOCK_DURATION_ID, BLOCK_GROUP_ID, BLOCK_ID, BLOCK_MORE_ID, SIMPLE_BLOCK_ID,
} from "./elementIds.js";
import { splitLacedFrames } from "./lacing.js";

export interface Frame {
  position: number;
  startMs: number;
  durationMs: number | null;
  data: Uint8Array;
  addition: Uint8Array | null;
}

export type FrameMap = Map<number, Frame[]>;

export interface BlockContext {
  window: FileWindow;
  wantedTracks: ReadonlyMap<number, number | null>;
  nanosecondsPerTick: number;
}

interface BlockExtras {
  durationTicks: number | null;
  addition: Uint8Array | null;
}

const BLOCK_HEAD_BYTES = 11;
const NANOSECONDS_PER_MILLISECOND = 1_000_000;
const PRIMARY_ADDITION_ID = 1;
const NO_EXTRAS: BlockExtras = { durationTicks: null, addition: null };

export async function readChildHeader(window: FileWindow, offset: number, parentEnd: number): Promise<ElementHeader> {
  const header = await readHeaderAt(window, offset);
  if (!header) throw corrupt("Invalid element header", offset);
  if (header.size !== UNKNOWN_SIZE && offset + header.headerLength + header.size > parentEnd) throw corrupt("Element exceeds its parent", offset);
  return header;
}

export function appendFrames(target: FrameMap, track: number, frames: readonly Frame[]): void {
  let list = target.get(track);
  if (!list) target.set(track, (list = []));
  for (const frame of frames) list.push(frame);
}

async function readBlock(context: BlockContext, bodyStart: number, size: number, clusterTicks: number, extras: BlockExtras, frames: FrameMap): Promise<number | null> {
  const head = await context.window.read(bodyStart, Math.min(size, BLOCK_HEAD_BYTES));
  const track = readVint(head, 0);
  if (!track) throw corrupt("Invalid block", bodyStart);
  const defaultDurationNs = context.wantedTracks.get(track.value);
  if (defaultDurationNs === undefined) return null;
  const headerLength = track.length + 3;
  if (size < headerLength) throw corrupt("Block is too short", bodyStart);
  const block = (await context.window.readExact(bodyStart, size)).slice();
  const relativeTicks = new DataView(block.buffer, block.byteOffset).getInt16(track.length);
  const payloads = splitLacedFrames(block.subarray(headerLength), block[headerLength - 1]!, bodyStart);
  const toMs = (ticks: number): number => (ticks * context.nanosecondsPerTick) / NANOSECONDS_PER_MILLISECOND;
  const blockDurationMs = extras.durationTicks === null ? null : toMs(extras.durationTicks);
  const defaultDurationMs = defaultDurationNs === null ? null : defaultDurationNs / NANOSECONDS_PER_MILLISECOND;
  const laceStepMs = defaultDurationMs ?? (blockDurationMs === null ? null : blockDurationMs / payloads.length);
  const frameDurationMs = payloads.length === 1 ? blockDurationMs ?? defaultDurationMs : laceStepMs;
  const startMs = toMs(clusterTicks + relativeTicks);
  appendFrames(frames, track.value, payloads.map((payload, index) => ({
    position: bodyStart,
    startMs: Math.round(startMs + index * (laceStepMs ?? 0)),
    durationMs: frameDurationMs === null ? null : Math.round(frameDurationMs),
    data: payloads.length === 1 ? payload : payload.slice(),
    addition: index === 0 ? extras.addition : null,
  })));
  return track.value;
}

function primaryAddition(additions: Uint8Array): Uint8Array | null {
  for (const more of childElements(additions)) {
    if (more.id !== BLOCK_MORE_ID) continue;
    let additionId = PRIMARY_ADDITION_ID;
    let additional: Uint8Array | null = null;
    for (const { id, data } of childElements(more.data)) {
      if (id === BLOCK_ADD_ID_ID) additionId = readUnsigned(data);
      else if (id === BLOCK_ADDITIONAL_ID) additional = data;
    }
    if (additionId === PRIMARY_ADDITION_ID && additional) return additional.slice();
  }
  return null;
}

async function readBlockGroup(context: BlockContext, bodyStart: number, bodyEnd: number, clusterTicks: number, frames: FrameMap): Promise<number | null> {
  const extras: BlockExtras = { durationTicks: null, addition: null };
  let block: { start: number; size: number } | null = null;
  let additions: { start: number; size: number } | null = null;
  let position = bodyStart;
  while (position < bodyEnd) {
    const header = await readChildHeader(context.window, position, bodyEnd);
    if (header.size === UNKNOWN_SIZE) throw corrupt("Unsized element inside a block group", position);
    const start = position + header.headerLength;
    if (header.id === BLOCK_ID) block = { start, size: header.size };
    else if (header.id === BLOCK_DURATION_ID) extras.durationTicks = readUnsigned(await context.window.readExact(start, header.size));
    else if (header.id === BLOCK_ADDITIONS_ID) additions = { start, size: header.size };
    position = start + header.size;
  }
  if (!block) return null;
  if (additions && await isWantedBlock(context, block.start)) {
    extras.addition = primaryAddition(await context.window.readExact(additions.start, additions.size));
  }
  return readBlock(context, block.start, block.size, clusterTicks, extras, frames);
}

async function isWantedBlock(context: BlockContext, blockStart: number): Promise<boolean> {
  const track = readVint(await context.window.read(blockStart, BLOCK_HEAD_BYTES), 0);
  return track !== null && context.wantedTracks.has(track.value);
}

export function isBlockElement(id: number): boolean {
  return id === SIMPLE_BLOCK_ID || id === BLOCK_GROUP_ID;
}

export function readBlockElement(context: BlockContext, header: ElementHeader, offset: number, clusterTicks: number, frames: FrameMap): Promise<number | null> {
  const start = offset + header.headerLength;
  return header.id === SIMPLE_BLOCK_ID
    ? readBlock(context, start, header.size, clusterTicks, NO_EXTRAS, frames)
    : readBlockGroup(context, start, start + header.size, clusterTicks, frames);
}
