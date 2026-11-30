import type { SubtitleFormat } from "../types.js";

export type TextCodec = "plain" | "ass" | "ssa" | "webvtt" | "webmWebvtt";

const TEXT_CODECS: ReadonlyMap<string, TextCodec> = new Map([
  ["S_TEXT/UTF8", "plain"],
  ["S_TEXT/UTF-8", "plain"],
  ["S_TEXT/ASCII", "plain"],
  ["S_TEXT/ASS", "ass"],
  ["S_ASS", "ass"],
  ["S_TEXT/SSA", "ssa"],
  ["S_SSA", "ssa"],
  ["S_TEXT/WEBVTT", "webvtt"],
  ["D_WEBVTT/SUBTITLES", "webmWebvtt"],
  ["D_WEBVTT/CAPTIONS", "webmWebvtt"],
  ["D_WEBVTT/DESCRIPTIONS", "webmWebvtt"],
]);

const OUTPUT_FORMATS: Record<TextCodec, SubtitleFormat> = { plain: "srt", ass: "ass", ssa: "ssa", webvtt: "vtt", webmWebvtt: "vtt" };

export const textCodecOf = (codecId: string): TextCodec | null => TEXT_CODECS.get(codecId) ?? null;

export function outputFormatOf(codecId: string): SubtitleFormat | null {
  const codec = textCodecOf(codecId);
  return codec && OUTPUT_FORMATS[codec];
}

export const isCaptionsCodec = (codecId: string): boolean => codecId === "D_WEBVTT/CAPTIONS";
