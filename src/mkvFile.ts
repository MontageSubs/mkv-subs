import { corrupt, MkvSubsError } from "./errors.js";
import type { FrameMap } from "./matroska/blocks.js";
import { MatroskaHeader, readMatroskaHeader } from "./matroska/layout.js";
import type { SubtitleTrackEntry } from "./matroska/tracks.js";
import { renderTrack } from "./output/renderTrack.js";
import { readFrames } from "./reading/readFrames.js";
import type { ProgressListener, ReadPlan } from "./reading/readPlan.js";
import { blobSource, ByteSource } from "./source/byteSource.js";
import { FileWindow } from "./source/fileWindow.js";
import type { AudioTrack, ExtractedSubtitle, ExtractionMode, ExtractionResult, ExtractOptions, SubtitleTrack, TrackFailure } from "./types.js";

export interface MkvFile {
  readonly subtitleTracks: readonly SubtitleTrack[];
  readonly audioTracks: readonly AudioTrack[];
  extract(options?: ExtractOptions): Promise<ExtractionResult>;
}

const EXTRACTION_MODES: ReadonlySet<ExtractionMode> = new Set(["auto", "scan", "sampled"]);

function validateOptions({ mode, workers }: ExtractOptions): void {
  if (mode !== undefined && !EXTRACTION_MODES.has(mode)) throw new MkvSubsError("INVALID_OPTION", `Unknown mode: ${mode}`);
  if (workers !== undefined && !(Number.isInteger(workers) && workers >= 0)) {
    throw new MkvSubsError("INVALID_OPTION", "workers must be a non-negative integer");
  }
}

function selectTracks(entries: readonly SubtitleTrackEntry[], numbers: readonly number[] | undefined): SubtitleTrackEntry[] {
  if (!numbers) return entries.filter(({ info }) => !info.unsupportedReason);
  return [...new Set(numbers)].map((number) => {
    const entry = entries.find(({ info }) => info.number === number);
    if (!entry) throw new MkvSubsError("TRACK_NOT_FOUND", `No subtitle track with number ${number}`);
    const { unsupportedReason, codecId } = entry.info;
    if (unsupportedReason) throw new MkvSubsError("UNSUPPORTED_TRACK", `Track ${number} (${codecId}) is unsupported: ${unsupportedReason}`);
    return entry;
  });
}

function monotonic(listener: ProgressListener | undefined): ProgressListener {
  let reported = 0;
  return (fraction) => {
    const next = Math.min(1, fraction);
    if (next <= reported) return;
    reported = next;
    listener?.(next);
  };
}

async function renderTracks(entries: readonly SubtitleTrackEntry[], frames: FrameMap, signal: AbortSignal | undefined): Promise<Pick<ExtractionResult, "subtitles" | "failures">> {
  const subtitles: ExtractedSubtitle[] = [];
  const failures: TrackFailure[] = [];
  for (const entry of entries) {
    signal?.throwIfAborted();
    try {
      subtitles.push(await renderTrack(entry, frames.get(entry.info.number) ?? []));
    } catch (error) {
      if (!(error instanceof MkvSubsError)) throw error;
      failures.push({ track: { ...entry.info }, error });
    }
  }
  return { subtitles, failures };
}

async function extractTracks(input: Blob | ByteSource, header: MatroskaHeader, options: ExtractOptions): Promise<ExtractionResult> {
  validateOptions(options);
  options.signal?.throwIfAborted();
  const selected = selectTracks(header.subtitles, options.tracks);
  if (!selected.length) return { method: "scan", subtitles: [], failures: [] };
  const { layout } = header;
  if (layout.isTruncated) throw corrupt("File ends before the segment does", layout.segmentEnd);
  const plan: ReadPlan = {
    layout,
    wantedTracks: new Map(selected.map(({ info, defaultDurationNs }) => [info.number, defaultDurationNs])),
    trackUids: new Map(selected.map(({ info }) => [info.number, info.uid])),
    mode: options.mode ?? "auto",
  };
  const onProgress = monotonic(options.onProgress);
  const { frames, method } = await readFrames(input, plan, options, onProgress);
  const rendered = await renderTracks(selected, frames, options.signal);
  onProgress(1);
  return { method, ...rendered };
}

export async function openMkv(input: Blob | ByteSource, { signal }: { signal?: AbortSignal | undefined } = {}): Promise<MkvFile> {
  signal?.throwIfAborted();
  const source = input instanceof Blob ? blobSource(input) : input;
  const header = await readMatroskaHeader(new FileWindow(source, { signal }));
  return {
    subtitleTracks: header.subtitles.map(({ info }) => ({ ...info })),
    audioTracks: header.audio,
    extract: (options = {}) => extractTracks(input, header, options),
  };
}
