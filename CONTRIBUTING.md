# Contributing

## Setup

You need Node.js 22 or later.

```sh
npm ci
npm test
```

## Project layout

| Path | Responsibility |
| --- | --- |
| `src/source` | Byte access, read buffering and pausing |
| `src/matroska` | EBML and Matroska parsing |
| `src/reading` | Indexed reads, scanning and Web Workers |
| `src/output` | Rendering subtitle documents |
| `test` | Tests, fixtures, test helpers and a type check from a consumer's view |

## Guidelines

- Keep changes focused, and add a test for every behavior change.
- Do not add runtime dependencies.
- Express intent through names and structure; the source code does not use comments.
- Never drop data silently. Report what cannot be read.
- Image-based subtitles and attachments are currently out of scope. Please open an issue before working on a new feature.

## Test data

Some tests compare output with `mkvextract` results for small files created for this project. Others build Matroska data in code. Do not commit copyrighted video or subtitle content.

## Reporting bugs

Include the codec ID, the program that created the file, and the output of `mkvmerge -J` if you can. Remove private information first.
