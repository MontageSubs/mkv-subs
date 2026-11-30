# Changelog

This project follows [Semantic Versioning](https://semver.org/). Before 1.0.0, minor releases may include breaking changes.

## 0.1.2

- Reject an incomplete index before reading it, so progress no longer stalls at the end while the file is scanned.
- Expand package keywords.

## 0.1.1

- Publish releases through npm trusted publishing. No changes to the library.

## 0.1.0

First release, derived from the MKV reader in Montage Subtitle Translator.

- Extraction of SRT, ASS, SSA and WebVTT subtitles from Matroska and WebM.
- `auto`, `scan` and `sampled` extraction modes.
- Browser support with parallel Web Workers, and a file source for Node.js.
- Typed errors and per-track failure reporting.
