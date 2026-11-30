import { trimNewlines } from "../text.js";
import type { Cue } from "./timedCues.js";
import { srtTimestamp } from "./timestamps.js";

export function renderSubRip(cues: readonly Cue[]): { text: string; cueCount: number } {
  const blocks = cues
    .map((cue) => ({ ...cue, text: trimNewlines(cue.text) }))
    .filter((cue) => cue.text.trim())
    .map((cue, index) => `${index + 1}\n${srtTimestamp(cue.startMs)} --> ${srtTimestamp(cue.endMs)}\n${cue.text}\n`);
  return { text: blocks.join("\n"), cueCount: blocks.length };
}
