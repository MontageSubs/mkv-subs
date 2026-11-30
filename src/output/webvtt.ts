import { trimNewlines } from "../text.js";
import type { Cue } from "./timedCues.js";
import { vttTimestamp } from "./timestamps.js";

interface VttCue {
  identifier: string;
  settings: string;
  comment: string;
  payload: string;
}

function splitLines(text: string, leadingLines: number): string[] {
  const lines = text.split("\n");
  return [...Array.from({ length: leadingLines }, (_, index) => lines[index] ?? ""), lines.slice(leadingLines).join("\n")];
}

export function matroskaVttCue({ text, addition }: Cue): VttCue {
  const [settings, identifier, comment] = splitLines(addition ?? "", 2) as [string, string, string];
  return { identifier, settings, comment, payload: text };
}

export function webmVttCue({ text }: Cue): VttCue {
  const [identifier, settings, payload] = splitLines(text, 2) as [string, string, string];
  return { identifier, settings, comment: "", payload };
}

export function renderWebVtt(cues: readonly Cue[], globalBlocks: string, readCue: (cue: Cue) => VttCue): { text: string; cueCount: number } {
  const header = trimNewlines(globalBlocks.replace(/^\uFEFF/, ""));
  const rendered = cues.flatMap((cue) => {
    const { identifier, settings, comment, payload } = readCue(cue);
    const body = trimNewlines(payload);
    if (!body.trim()) return [];
    const timing = `${vttTimestamp(cue.startMs)} --> ${vttTimestamp(cue.endMs)}${settings.trim() ? ` ${settings.trim()}` : ""}`;
    const note = trimNewlines(comment);
    return [`${note ? `${note}\n\n` : ""}${identifier ? `${identifier}\n` : ""}${timing}\n${body}`];
  });
  const blocks = [header.startsWith("WEBVTT") ? header : "WEBVTT", ...rendered];
  return { text: `${blocks.join("\n\n")}\n`, cueCount: rendered.length };
}
