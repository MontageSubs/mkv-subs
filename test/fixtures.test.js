import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { openMkv } from "../dist/index.js";
import { openFileSource } from "../dist/node.js";

const fixture = (name) => new URL(`fixtures/${name}`, import.meta.url);
const comparable = (text) => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trimEnd();

for (const name of ["all", "zlib"]) {
  for (const mode of ["auto", "scan", "sampled"]) {
    test(`${name}.mkv matches mkvextract in ${mode} mode`, async () => {
      const source = await openFileSource(fixture(`${name}.mkv`));
      try {
        const { method, subtitles } = await (await openMkv(source)).extract({ mode });
        assert.equal(method, mode === "scan" ? "scan" : "index");
        assert.equal(subtitles.length, name === "all" ? 4 : 2);
        for (const { track, format, text } of subtitles) {
          assert.equal(comparable(text), comparable(await readFile(fixture(`expected/${name}-${track.number}.${format}`), "utf8")));
        }
      } finally {
        await source.close();
      }
    });
  }
}

test("auto mode scans when frame statistics are missing", async () => {
  const mkv = await openMkv(new Blob([await readFile(fixture("nostats.mkv"))]));
  assert.equal((await mkv.extract()).method, "scan");
  assert.equal((await mkv.extract({ mode: "sampled" })).method, "sampled-index");
});
