import type { Frame } from "../matroska/blocks.js";
import { textCodecOf } from "../matroska/codecs.js";
import { decodeContent, SCOPE_CODEC_PRIVATE } from "../matroska/contentEncoding.js";
import type { SubtitleTrackEntry } from "../matroska/tracks.js";
import type { ExtractedSubtitle } from "../types.js";
import { decodeText } from "../text.js";
import { decodeCues } from "./timedCues.js";
import { renderSubRip } from "./subrip.js";
import { renderSubStationAlpha } from "./substationAlpha.js";
import { matroskaVttCue, renderWebVtt, webmVttCue } from "./webvtt.js";

export async function renderTrack(entry: SubtitleTrackEntry, frames: readonly Frame[]): Promise<ExtractedSubtitle> {
  const codec = textCodecOf(entry.info.codecId)!;
  const cues = await decodeCues(frames, entry.encodings);
  const codecPrivate = entry.codecPrivate ? decodeText(await decodeContent(entry.codecPrivate, entry.encodings, SCOPE_CODEC_PRIVATE)) : "";
  const rendered = codec === "ass" || codec === "ssa" ? renderSubStationAlpha(cues, codecPrivate, codec)
    : codec === "webvtt" ? renderWebVtt(cues, codecPrivate, matroskaVttCue)
    : codec === "webmWebvtt" ? renderWebVtt(cues, "", webmVttCue)
    : renderSubRip(cues);
  return { track: { ...entry.info }, format: entry.info.format!, ...rendered };
}
