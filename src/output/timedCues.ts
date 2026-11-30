import { MkvSubsError } from "../errors.js";
import type { Frame } from "../matroska/blocks.js";
import { ContentEncoding, decodeContent, SCOPE_FRAMES } from "../matroska/contentEncoding.js";
import { decodeText } from "../text.js";

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
  addition: string | null;
}

const FALLBACK_CUE_MS = 2000;
const MAX_TRACK_BYTES = 256 * 1024 * 1024;

export async function decodeCues(frames: readonly Frame[], encodings: readonly ContentEncoding[]): Promise<Cue[]> {
  const ordered = [...frames].sort((a, b) => a.startMs - b.startMs || a.position - b.position);
  const cues: Cue[] = [];
  let nextStartIndex = 0;
  let decodedBytes = 0;
  for (const [index, frame] of ordered.entries()) {
    while (nextStartIndex < ordered.length && (nextStartIndex <= index || ordered[nextStartIndex]!.startMs <= frame.startMs)) nextStartIndex++;
    const nextStart = ordered[nextStartIndex]?.startMs ?? Infinity;
    const content = await decodeContent(frame.data, encodings, SCOPE_FRAMES);
    decodedBytes += content.length;
    if (decodedBytes > MAX_TRACK_BYTES) throw new MkvSubsError("DECODE_FAILED", "Decoded track exceeds the size limit");
    cues.push({
      startMs: frame.startMs,
      endMs: frame.durationMs === null ? Math.min(frame.startMs + FALLBACK_CUE_MS, nextStart) : frame.startMs + frame.durationMs,
      text: decodeText(content),
      addition: frame.addition && decodeText(frame.addition),
    });
  }
  return cues;
}
