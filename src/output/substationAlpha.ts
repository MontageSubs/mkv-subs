import { MkvSubsError } from "../errors.js";
import { trimTrailingNewlines } from "../text.js";
import type { Cue } from "./timedCues.js";
import { assTimestamp } from "./timestamps.js";

interface Dialogue {
  readOrder: number;
  line: string;
}

const FIELDS_BEFORE_TEXT = 2;
const EVENTS_SECTION = /^\[Events\][ \t]*$/im;
const NEXT_SECTION = /^\[[^\]\n]+\][ \t]*$/m;

const DIALECTS = {
  ass: { scriptType: "v4.00+", layerField: "Layer", layerValue: (layer: string) => layer },
  ssa: { scriptType: "v4.00", layerField: "Marked", layerValue: () => "Marked=0" },
} as const;

type Dialect = keyof typeof DIALECTS;

function parseDialogue(cue: Cue, dialect: Dialect): Dialogue {
  const fields = cue.text.split(",", FIELDS_BEFORE_TEXT);
  const readOrder = Number(fields[0]);
  if (fields.length < FIELDS_BEFORE_TEXT || !fields[0] || !Number.isInteger(readOrder)) {
    throw new MkvSubsError("DECODE_FAILED", `Invalid ${dialect.toUpperCase()} event at ${cue.startMs} ms`);
  }
  const rest = trimTrailingNewlines(cue.text.slice(fields[0].length + fields[1]!.length + FIELDS_BEFORE_TEXT)).replaceAll("\n", "\\N");
  return { readOrder, line: `Dialogue: ${DIALECTS[dialect].layerValue(fields[1]!)},${assTimestamp(cue.startMs)},${assTimestamp(cue.endMs)},${rest}` };
}

function eventsFormatOf(dialect: Dialect): string {
  return `Format: ${DIALECTS[dialect].layerField}, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;
}

function insertEvents(header: string, lines: readonly string[], dialect: Dialect): string {
  const base = header || `[Script Info]\nScriptType: ${DIALECTS[dialect].scriptType}`;
  const complete = EVENTS_SECTION.test(base) ? base : `${base}\n\n[Events]\n${eventsFormatOf(dialect)}`;
  const events = EVENTS_SECTION.exec(complete)!;
  const bodyStart = events.index + events[0].length;
  const following = NEXT_SECTION.exec(complete.slice(bodyStart));
  const splitAt = following ? bodyStart + following.index : complete.length;
  const eventsPart = [complete.slice(0, splitAt).trimEnd(), ...lines].join("\n");
  const trailing = complete.slice(splitAt);
  return trailing ? `${eventsPart}\n\n${trailing}\n` : `${eventsPart}\n`;
}

export function renderSubStationAlpha(cues: readonly Cue[], codecPrivate: string, dialect: Dialect): { text: string; cueCount: number } {
  const dialogues = cues.map((cue) => parseDialogue(cue, dialect)).sort((a, b) => a.readOrder - b.readOrder);
  const header = codecPrivate.replace(/^\uFEFF/, "").trimEnd();
  return { text: insertEvents(header, dialogues.map(({ line }) => line), dialect), cueCount: dialogues.length };
}
