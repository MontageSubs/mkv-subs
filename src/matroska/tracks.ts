import type { AudioTrack, SubtitleTrack } from "../types.js";
import { isCaptionsCodec, outputFormatOf } from "./codecs.js";
import { ContentEncoding, parseContentEncodings, unsupportedEncodingOf } from "./contentEncoding.js";
import { decodeUtf8 } from "../text.js";
import { childElements, readUnsigned, readUnsignedText } from "./ebml.js";
import {
  CODEC_ID, CODEC_PRIVATE_ID, CONTENT_ENCODINGS_ID, DEFAULT_DURATION_ID, FLAG_DEFAULT_ID, FLAG_FORCED_ID, FLAG_HEARING_IMPAIRED_ID,
  TRACK_ENTRY_ID, TRACK_LANGUAGE_BCP47_ID, TRACK_LANGUAGE_ID, TRACK_NAME_ID, TRACK_NUMBER_ID, TRACK_TYPE_ID, TRACK_UID_ID,
} from "./elementIds.js";

export interface SubtitleTrackEntry {
  info: SubtitleTrack;
  codecPrivate: Uint8Array | null;
  encodings: ContentEncoding[];
  defaultDurationNs: number | null;
}

export interface ParsedTracks {
  subtitles: SubtitleTrackEntry[];
  audio: AudioTrack[];
}

const AUDIO_TRACK_TYPE = 0x02;
const SUBTITLE_TRACK_TYPE = 0x11;

function readTrackEntry(body: Uint8Array): { type: number; entry: SubtitleTrackEntry } {
  let type = 0;
  const info: SubtitleTrack = {
    number: 0, uid: null, codecId: "", format: null, unsupportedReason: null, language: null, languageBcp47: null, name: null,
    isDefault: true, isForced: false, isHearingImpaired: false,
  };
  const entry: SubtitleTrackEntry = { info, codecPrivate: null, encodings: [], defaultDurationNs: null };
  for (const { id, data } of childElements(body)) {
    switch (id) {
      case TRACK_NUMBER_ID: info.number = readUnsigned(data); break;
      case TRACK_UID_ID: info.uid = readUnsignedText(data); break;
      case TRACK_TYPE_ID: type = readUnsigned(data); break;
      case CODEC_ID: info.codecId = decodeUtf8(data); break;
      case CODEC_PRIVATE_ID: entry.codecPrivate = data.slice(); break;
      case DEFAULT_DURATION_ID: entry.defaultDurationNs = readUnsigned(data) || null; break;
      case TRACK_LANGUAGE_ID: info.language = decodeUtf8(data) || null; break;
      case TRACK_LANGUAGE_BCP47_ID: info.languageBcp47 = decodeUtf8(data) || null; break;
      case TRACK_NAME_ID: info.name = decodeUtf8(data).trim() || null; break;
      case FLAG_DEFAULT_ID: info.isDefault = readUnsigned(data) !== 0; break;
      case FLAG_FORCED_ID: info.isForced = readUnsigned(data) !== 0; break;
      case FLAG_HEARING_IMPAIRED_ID: info.isHearingImpaired = readUnsigned(data) !== 0; break;
      case CONTENT_ENCODINGS_ID: entry.encodings = parseContentEncodings(data); break;
    }
  }
  return { type, entry };
}

function describeSubtitleSupport(entry: SubtitleTrackEntry): void {
  const { info } = entry;
  const format = outputFormatOf(info.codecId);
  info.unsupportedReason = format ? unsupportedEncodingOf(entry.encodings) : "codec";
  info.format = info.unsupportedReason ? null : format;
  if (isCaptionsCodec(info.codecId)) info.isHearingImpaired = true;
}

export function parseTracks(tracksBody: Uint8Array): ParsedTracks {
  const parsed: ParsedTracks = { subtitles: [], audio: [] };
  for (const { id, data } of childElements(tracksBody)) {
    if (id !== TRACK_ENTRY_ID) continue;
    const { type, entry } = readTrackEntry(data);
    if (type === AUDIO_TRACK_TYPE) {
      const { language, languageBcp47, isDefault } = entry.info;
      parsed.audio.push({ language, languageBcp47, isDefault });
    } else if (type === SUBTITLE_TRACK_TYPE && entry.info.number > 0) {
      describeSubtitleSupport(entry);
      parsed.subtitles.push(entry);
    }
  }
  return parsed;
}
