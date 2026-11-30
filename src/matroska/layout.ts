import { MkvSubsError } from "../errors.js";
import type { FileWindow } from "../source/fileWindow.js";
import { readHeaderAt, readUnsigned, childElements, UNKNOWN_SIZE } from "./ebml.js";
import { CLUSTER_ID, CUES_ID, EBML_HEADER_ID, INFO_ID, SEEK_HEAD_ID, SEGMENT_ID, TAGS_ID, TIMECODE_SCALE_ID, TRACKS_ID, VOID_ID } from "./elementIds.js";
import { collectSeekTargets, SeekTargets } from "./seekHead.js";
import { ParsedTracks, parseTracks } from "./tracks.js";

export interface SegmentLayout {
  segmentStart: number;
  segmentEnd: number;
  isTruncated: boolean;
  clusterStart: number;
  clustersHaveKnownSize: boolean;
  nanosecondsPerTick: number;
  cuesOffset: number | null;
  tagsOffset: number | null;
}

export interface MatroskaHeader extends ParsedTracks {
  layout: SegmentLayout;
}

const DEFAULT_TIMECODE_SCALE = 1_000_000;
const MAX_METADATA_BYTES = 32 * 1024 * 1024;
const MAX_SEEK_HEAD_HOPS = 4;

export async function readElementBody(window: FileWindow, offset: number, expectedId: number, maxBytes: number): Promise<Uint8Array | null> {
  const header = await readHeaderAt(window, offset);
  if (!header || header.id !== expectedId || header.size === UNKNOWN_SIZE || header.size > maxBytes) return null;
  const bytes = await window.read(offset + header.headerLength, header.size);
  return bytes.length === header.size ? bytes.slice() : null;
}

function parseTimecodeScale(infoBody: Uint8Array): number {
  for (const { id, data } of childElements(infoBody)) {
    if (id === TIMECODE_SCALE_ID) return readUnsigned(data) || DEFAULT_TIMECODE_SCALE;
  }
  return DEFAULT_TIMECODE_SCALE;
}

async function followSeekHeads(window: FileWindow, segmentStart: number, targets: SeekTargets): Promise<void> {
  const visited = new Set<number>();
  for (let hop = 0; hop < MAX_SEEK_HEAD_HOPS; hop++) {
    const next = targets.get(SEEK_HEAD_ID)?.find((position) => !visited.has(position));
    if (next === undefined) return;
    visited.add(next);
    const body = await readElementBody(window, segmentStart + next, SEEK_HEAD_ID, MAX_METADATA_BYTES);
    if (body) collectSeekTargets(body, targets);
  }
}

export async function readMatroskaHeader(window: FileWindow): Promise<MatroskaHeader> {
  const ebml = await readHeaderAt(window, 0);
  if (!ebml || ebml.id !== EBML_HEADER_ID || ebml.size === UNKNOWN_SIZE) throw new MkvSubsError("NOT_MATROSKA", "Missing EBML header");
  let segmentOffset = ebml.headerLength + ebml.size;
  let segment = await readHeaderAt(window, segmentOffset);
  while (segment?.id === VOID_ID && segment.size !== UNKNOWN_SIZE) {
    segmentOffset += segment.headerLength + segment.size;
    segment = await readHeaderAt(window, segmentOffset);
  }
  if (!segment || segment.id !== SEGMENT_ID) throw new MkvSubsError("NOT_MATROSKA", "Missing Matroska segment");
  const segmentStart = segmentOffset + segment.headerLength;
  const declaredEnd = segment.size === UNKNOWN_SIZE ? window.size : segmentStart + segment.size;
  const segmentEnd = Math.min(window.size, declaredEnd);

  const offsets = new Map<number, number>();
  const targets: SeekTargets = new Map();
  let clustersHaveKnownSize = true;
  let position = segmentStart;
  while (position < segmentEnd) {
    const header = await readHeaderAt(window, position);
    if (!header) break;
    if (header.id === CLUSTER_ID) {
      clustersHaveKnownSize = header.size !== UNKNOWN_SIZE;
      break;
    }
    const next = position + header.headerLength + header.size;
    if (header.size === UNKNOWN_SIZE || next > segmentEnd) break;
    offsets.set(header.id, position);
    if (header.id === SEEK_HEAD_ID) {
      const body = await readElementBody(window, position, SEEK_HEAD_ID, MAX_METADATA_BYTES);
      if (body) collectSeekTargets(body, targets);
    }
    position = next;
  }
  await followSeekHeads(window, segmentStart, targets);

  const offsetOf = (id: number): number | null => {
    const sought = targets.get(id)?.[0];
    return offsets.get(id) ?? (sought === undefined ? null : segmentStart + sought);
  };
  const bodyOf = async (id: number): Promise<Uint8Array | null> => {
    const offset = offsetOf(id);
    return offset === null ? null : readElementBody(window, offset, id, MAX_METADATA_BYTES);
  };

  const tracksBody = await bodyOf(TRACKS_ID);
  if (!tracksBody) throw new MkvSubsError("CORRUPT_DATA", "Track list is missing or unreadable");
  const infoBody = await bodyOf(INFO_ID);
  return {
    ...parseTracks(tracksBody),
    layout: {
      segmentStart,
      segmentEnd,
      isTruncated: declaredEnd > window.size,
      clusterStart: position,
      clustersHaveKnownSize,
      nanosecondsPerTick: infoBody ? parseTimecodeScale(infoBody) : DEFAULT_TIMECODE_SCALE,
      cuesOffset: offsetOf(CUES_ID),
      tagsOffset: offsetOf(TAGS_ID),
    },
  };
}
