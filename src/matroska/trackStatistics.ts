import { decodeUtf8 } from "../text.js";
import { childElements, readUnsignedText } from "./ebml.js";
import { SIMPLE_TAG_ID, TAG_ID, TAG_NAME_ID, TAG_STRING_ID, TAG_TARGETS_ID, TAG_TRACK_UID_ID } from "./elementIds.js";

const FRAME_COUNT_TAG = "NUMBER_OF_FRAMES";

function frameCountOf(tagBody: Uint8Array): number | null {
  for (const field of childElements(tagBody)) {
    if (field.id !== SIMPLE_TAG_ID) continue;
    let name = "";
    let value = "";
    for (const { id, data } of childElements(field.data)) {
      if (id === TAG_NAME_ID) name = decodeUtf8(data);
      else if (id === TAG_STRING_ID) value = decodeUtf8(data).trim();
    }
    if (name === FRAME_COUNT_TAG && /^\d+$/.test(value)) return Number(value);
  }
  return null;
}

function trackUidsOf(tagBody: Uint8Array): string[] {
  return [...childElements(tagBody)]
    .filter(({ id }) => id === TAG_TARGETS_ID)
    .flatMap(({ data }) => [...childElements(data)].filter(({ id }) => id === TAG_TRACK_UID_ID))
    .map(({ data }) => readUnsignedText(data));
}

export function parseFrameCountsByTrackUid(tagsBody: Uint8Array): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tag of childElements(tagsBody)) {
    if (tag.id !== TAG_ID) continue;
    const frames = frameCountOf(tag.data);
    if (frames === null) continue;
    for (const uid of trackUidsOf(tag.data)) counts.set(uid, frames);
  }
  return counts;
}
