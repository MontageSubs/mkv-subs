import { childElements, readUnsigned } from "./ebml.js";
import { CUES_ID, INFO_ID, SEEK_HEAD_ID, SEEK_ID, SEEK_POSITION_ID, SEEK_TARGET_ID, TAGS_ID, TRACKS_ID } from "./elementIds.js";

export type SeekTargets = Map<number, number[]>;

const INDEXED_IDS: ReadonlySet<number> = new Set([TRACKS_ID, INFO_ID, CUES_ID, TAGS_ID, SEEK_HEAD_ID]);

export function collectSeekTargets(seekHeadBody: Uint8Array, targets: SeekTargets): void {
  for (const seek of childElements(seekHeadBody)) {
    if (seek.id !== SEEK_ID) continue;
    let target = 0;
    let position: number | null = null;
    for (const { id, data } of childElements(seek.data)) {
      if (id === SEEK_TARGET_ID) target = readUnsigned(data);
      else if (id === SEEK_POSITION_ID) position = readUnsigned(data);
    }
    if (position === null || !INDEXED_IDS.has(target)) continue;
    const positions = targets.get(target);
    if (positions) positions.push(position);
    else targets.set(target, [position]);
  }
}
