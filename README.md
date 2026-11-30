# mkv-subs: MKV Subtitle Extractor for JavaScript

[![npm](https://img.shields.io/npm/v/mkv-subs)](https://www.npmjs.com/package/mkv-subs)
[![CI](https://github.com/MontageSubs/mkv-subs/actions/workflows/ci.yml/badge.svg)](https://github.com/MontageSubs/mkv-subs/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

Extract subtitles from MKV (Matroska) and WebM files in browsers and Node.js.

- **Text subtitles:** SRT, ASS, SSA and WebVTT.
- **Fast when the file allows it:** uses a verified seek index, and otherwise scans, in parallel Web Workers for large files in the browser.
- **Explicit failures:** damaged files and undecodable tracks are reported.
- **Small:** written in TypeScript, with no runtime dependencies.

## Install

```sh
npm install mkv-subs
```

mkv-subs requires a modern browser or Node.js 22 or later. It is published as ES modules; Node.js 22.12 and later can also load it with `require()`.

## Quick start

### Browser

```ts
import { openMkv } from "mkv-subs";

const mkv = await openMkv(file);
const { subtitles, failures } = await mkv.extract();

for (const { track, format, text } of subtitles) {
  console.log(track.number, track.language, format, text);
}
```

`file` is any `File` or `Blob`. It is read in slices on the user's device and is never uploaded.

### Node.js

```js
import { writeFile } from "node:fs/promises";
import { openMkv } from "mkv-subs";
import { openFileSource } from "mkv-subs/node";

const source = await openFileSource("movie.mkv");
try {
  const mkv = await openMkv(source);
  const { subtitles } = await mkv.extract();
  for (const { track, format, text } of subtitles) {
    await writeFile(`movie.${track.number}.${format}`, text);
  }
} finally {
  await source.close();
}
```

## Supported formats

| Matroska codec ID | Output |
| --- | --- |
| `S_TEXT/UTF8`, `S_TEXT/UTF-8`, `S_TEXT/ASCII` | `srt` |
| `S_TEXT/ASS`, `S_ASS` | `ass` |
| `S_TEXT/SSA`, `S_SSA` | `ssa` |
| `S_TEXT/WEBVTT` | `vtt` |
| `D_WEBVTT/SUBTITLES`, `D_WEBVTT/CAPTIONS`, `D_WEBVTT/DESCRIPTIONS` | `vtt` |

Xiph, EBML and fixed-size lacing are supported, as are zlib compression and header stripping. ASS and SSA events are restored to their original order. WebVTT global blocks, cue settings, identifiers and comments are preserved.

**Not supported:** image-based subtitles (PGS, VobSub, DVB), attachments such as fonts, encrypted tracks, and bzlib or LZO compression. mkv-subs does not demux audio or video, convert between subtitle formats, or perform OCR.

## API

### `openMkv(input, options?)`

Reads the file header. `input` is a `Blob` or a [`ByteSource`](#custom-byte-sources); `options.signal` is an optional `AbortSignal`.

| Member | Description |
| --- | --- |
| `subtitleTracks` | All subtitle tracks, including unsupported ones |
| `audioTracks` | `language`, `languageBcp47` and `isDefault` of each audio track |
| `extract(options?)` | Extracts subtitles |

A subtitle track has these properties:

| Property | Description |
| --- | --- |
| `number`, `uid` | Track number, and the 64-bit UID as a string or `null` |
| `codecId` | Matroska codec ID |
| `format` | Output format, or `null` if unsupported |
| `unsupportedReason` | `"codec"`, `"encrypted"`, `"compression"` or `null` |
| `language`, `languageBcp47` | Values stored in the file, or `null`; they are never guessed |
| `name` | Track name or `null` |
| `isDefault`, `isForced`, `isHearingImpaired` | Track flags |

### `mkv.extract(options?)`

| Option | Default | Description |
| --- | --- | --- |
| `tracks` | All supported tracks | Track numbers to extract |
| `mode` | `"auto"` | [Extraction mode](#extraction-modes) |
| `workers` | Based on the device, up to 6 | Web Worker count for `Blob` input; `0` disables workers |
| `signal` | | `AbortSignal` |
| `pause` | | A `PauseGate`; call `set(true)` to pause and `set(false)` to resume |
| `onProgress` | | Called with an increasing fraction, ending at `1` |

It resolves to:

| Property | Description |
| --- | --- |
| `subtitles` | `{ track, format, text, cueCount }` for each extracted track |
| `failures` | `{ track, error }` for each selected track that could not be decoded |
| `method` | `"index"`, `"sampled-index"` or `"scan"` |

Always check `failures`: one bad track does not discard the others. A cue with no stored duration lasts up to 2 seconds, ending earlier if the next cue starts.

### Extraction modes

Many MKV files have a seek index that locates subtitle blocks, which avoids reading the whole file.

| Mode | Behavior |
| --- | --- |
| `auto` | Uses the index only if, for every selected track, the number of frames found matches the track's `NUMBER_OF_FRAMES` statistic. Otherwise scans |
| `scan` | Reads every cluster, ignoring the index and statistics |
| `sampled` | Same as `auto` when statistics exist. Without them, trusts the index after checking up to 24 clusters |

> [!WARNING]
> A `sampled-index` result can silently miss subtitles because only part of the file was checked.

`auto` relies on metadata in the file. Use `scan` if that metadata cannot be trusted.

### Errors

mkv-subs throws, or reports in `failures`, an `MkvSubsError` with one of these codes:

| Code | Meaning |
| --- | --- |
| `NOT_MATROSKA` | The input is not a Matroska or WebM file |
| `CORRUPT_DATA` | The file is damaged or truncated; no partial result is returned |
| `TRACK_NOT_FOUND` | A requested track does not exist |
| `UNSUPPORTED_TRACK` | A requested track is unsupported |
| `DECODE_FAILED` | A track is invalid, or exceeds 16 MiB per decompressed frame or 256 MiB in total |
| `INVALID_OPTION` | An option is invalid |

`DECODE_FAILED` appears in `failures`; the others are thrown. Aborting rejects with the signal's reason, and I/O errors are passed through. Unsupported tracks are skipped unless you request them in `tracks`.

### Custom byte sources

Implement `ByteSource` to read from anywhere. `read` must return exactly `length` bytes, or fewer only at the end of the data. This example uses HTTP range requests:

```ts
import { openMkv, type ByteSource } from "mkv-subs";

const source: ByteSource = {
  size,
  async read(offset, length, signal) {
    const end = Math.min(size, offset + length) - 1;
    const response = await fetch(url, { headers: { Range: `bytes=${offset}-${end}` }, signal });
    if (response.status !== 206) throw new Error(`Range request failed: ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  },
};
```

You must know `size` in advance. Scanning a large remote file takes many requests.

## Web Workers

`Blob` input is read in module Web Workers where available. If a worker cannot start, for example because of a Content Security Policy, a cross-origin script, or a bundler that does not emit the worker file, mkv-subs reads on the current thread instead. `ByteSource` input is always read on the current thread.

Call `warmUpWorkers()` to start a worker ahead of time.

With Vite, add this configuration so that the worker also loads in the development server:

```js
export default {
  optimizeDeps: { exclude: ["mkv-subs"] },
  worker: { format: "es" },
};
```

## Origin

| Name | Role |
| --- | --- |
| [MontageSubs](https://github.com/MontageSubs) | The organization: a fan subtitle group that creates Chinese subtitles and open-source tools |
| [Montage Subtitle Translator](https://github.com/MontageSubs/subtitle-translator) | The application where this code was first developed and used |
| mkv-subs | A standalone library derived from that application and maintained by MontageSubs |

The translator needed to read subtitles from MKV files directly in the browser, and we did not find an npm package that met its needs. Because the problem is not specific to translation, we turned our solution into shared infrastructure. mkv-subs has no dependency on the translator.

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md). To report a vulnerability, see [SECURITY.md](./SECURITY.md).

## License

[MIT](./LICENSE) © MontageSubs
