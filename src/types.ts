import type { MkvSubsError } from "./errors.js";
import type { PauseGate } from "./source/pauseGate.js";

export type SubtitleFormat = "srt" | "ass" | "ssa" | "vtt";

export type UnsupportedReason = "codec" | "encrypted" | "compression";

export interface SubtitleTrack {
  number: number;
  uid: string | null;
  codecId: string;
  format: SubtitleFormat | null;
  unsupportedReason: UnsupportedReason | null;
  language: string | null;
  languageBcp47: string | null;
  name: string | null;
  isDefault: boolean;
  isForced: boolean;
  isHearingImpaired: boolean;
}

export interface AudioTrack {
  language: string | null;
  languageBcp47: string | null;
  isDefault: boolean;
}

export type ExtractionMode = "auto" | "scan" | "sampled";

export type ExtractionMethod = "index" | "sampled-index" | "scan";

export interface ExtractOptions {
  tracks?: readonly number[] | undefined;
  mode?: ExtractionMode | undefined;
  workers?: number | undefined;
  signal?: AbortSignal | undefined;
  pause?: PauseGate | undefined;
  onProgress?: ((fraction: number) => void) | undefined;
}

export interface ExtractedSubtitle {
  track: SubtitleTrack;
  format: SubtitleFormat;
  text: string;
  cueCount: number;
}

export interface TrackFailure {
  track: SubtitleTrack;
  error: MkvSubsError;
}

export interface ExtractionResult {
  method: ExtractionMethod;
  subtitles: ExtractedSubtitle[];
  failures: TrackFailure[];
}
