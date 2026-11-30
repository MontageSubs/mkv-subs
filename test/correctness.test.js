import assert from "node:assert/strict";
import { test } from "node:test";
import { openMkv, PauseGate } from "../dist/index.js";
import { blobOf, blockGroup, cluster, element, encoding, frameCountTag, matroska, simpleBlock, zlib } from "./helpers/matroska.js";

const extract = async (spec, options) => (await openMkv(blobOf(spec))).extract(options);
const srtTrack = { number: 1 };
const rejectsWith = (promise, code) => assert.rejects(promise, { name: "MkvSubsError", code });
const failsTrackWith = async (spec, code) => {
  const { subtitles, failures } = await extract(spec);
  assert.deepEqual(subtitles, []);
  assert.equal(failures[0].error.code, code);
};
const long = "x".repeat(300);

for (const lacing of ["xiph", "ebml"]) {
  test(`${lacing} lacing yields every frame`, async () => {
    const frames = ["one", long, "three"];
    const { subtitles } = await extract({ tracks: [srtTrack], clusters: [cluster(1000, blockGroup({ track: 1, time: 0, frames, lacing, duration: 3000 }))] });
    assert.equal(subtitles[0].cueCount, 3);
    assert.equal(subtitles[0].text, `1\n00:00:01,000 --> 00:00:02,000\none\n\n2\n00:00:02,000 --> 00:00:03,000\n${long}\n\n3\n00:00:03,000 --> 00:00:04,000\nthree\n`);
  });
}

test("fixed lacing uses the default duration", async () => {
  const { subtitles } = await extract({
    tracks: [{ number: 1, defaultDurationNs: 500_000_000 }],
    clusters: [cluster(0, simpleBlock({ track: 1, time: 0, frames: ["aaa", "bbb"], lacing: "fixed" }))],
  });
  assert.equal(subtitles[0].text, "1\n00:00:00,000 --> 00:00:00,500\naaa\n\n2\n00:00:00,500 --> 00:00:01,000\nbbb\n");
});

test("broken lacing is reported", async () => {
  await rejectsWith(extract({ tracks: [srtTrack], clusters: [cluster(0, simpleBlock({ track: 1, time: 0, frames: ["aaaa", "bbb"], lacing: "fixed" }))] }), "CORRUPT_DATA");
});

const oneCue = (frames) => [cluster(0, blockGroup({ track: 1, time: 0, frames, duration: 1000 }))];

test("chained header stripping and zlib are decoded in order", async () => {
  const stripped = zlib("Hello").subarray(2);
  const { subtitles } = await extract({
    tracks: [{ number: 1, encodings: [encoding({ order: 0, algorithm: 0 }), encoding({ order: 1, algorithm: 3, settings: zlib("Hello").subarray(0, 2) })] }],
    clusters: oneCue([stripped]),
  });
  assert.match(subtitles[0].text, /Hello/);
});

for (const [reason, options] of [["encrypted", { type: 1 }], ["compression", { algorithm: 1 }], ["compression", { algorithm: 2 }]]) {
  test(`${reason} track ${JSON.stringify(options)} is rejected explicitly`, async () => {
    const mkv = await openMkv(blobOf({ tracks: [{ number: 1, encodings: [encoding(options)] }], clusters: oneCue(["data"]) }));
    assert.equal(mkv.subtitleTracks[0].unsupportedReason, reason);
    assert.deepEqual((await mkv.extract()).subtitles, []);
    await rejectsWith(mkv.extract({ tracks: [1] }), "UNSUPPORTED_TRACK");
  });
}

test("invalid zlib data fails instead of dropping cues", async () => {
  await failsTrackWith({ tracks: [{ number: 1, encodings: [encoding({})] }], clusters: oneCue(["not zlib"]) }, "DECODE_FAILED");
});

test("oversized decompressed frames are refused", async () => {
  await failsTrackWith({ tracks: [{ number: 1, encodings: [encoding({})] }], clusters: oneCue([zlib(Buffer.alloc(17 * 1024 * 1024))]) }, "DECODE_FAILED");
});

test("image tracks are listed but unsupported", async () => {
  const mkv = await openMkv(blobOf({ tracks: [{ number: 1, codecId: "S_HDMV/PGS" }], clusters: oneCue(["x"]) }));
  assert.equal(mkv.subtitleTracks[0].unsupportedReason, "codec");
  await rejectsWith(mkv.extract({ tracks: [1] }), "UNSUPPORTED_TRACK");
  await rejectsWith(mkv.extract({ tracks: [9] }), "TRACK_NOT_FOUND");
});

test("ASS events follow ReadOrder and keep trailing sections", async () => {
  const { subtitles } = await extract({
    tracks: [{ number: 1, codecId: "S_TEXT/ASS", codecPrivate: Buffer.from("[Script Info]\r\n\r\n[Events]\r\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r\n\r\n[Fonts]\r\nfontname: a.ttf\r\n") }],
    clusters: [cluster(0,
      blockGroup({ track: 1, time: 0, frames: ["1,0,Default,,0,0,0,,later in file"], duration: 1000 }),
      blockGroup({ track: 1, time: 2000, frames: ["0,0,Default,,0,0,0,,earlier in file"], duration: 1000 }))],
  });
  assert.match(subtitles[0].text, /earlier in file\nDialogue: [^\n]*later in file\n\n\[Fonts\]\nfontname: a\.ttf\n$/);
});

test("malformed ASS events fail", async () => {
  await failsTrackWith({ tracks: [{ number: 1, codecId: "S_TEXT/ASS" }], clusters: oneCue(["broken"]) }, "DECODE_FAILED");
});

test("WebVTT keeps global blocks, settings, identifiers and comments", async () => {
  const { subtitles } = await extract({
    tracks: [{ number: 1, codecId: "S_TEXT/WEBVTT", codecPrivate: Buffer.from("WEBVTT\n\nSTYLE\n::cue {}") }],
    clusters: [cluster(0, blockGroup({ track: 1, time: 0, frames: ["Text"], duration: 1000, addition: "line:0\nfirst\nNOTE hi" }))],
  });
  assert.equal(subtitles[0].text, "WEBVTT\n\nSTYLE\n::cue {}\n\nNOTE hi\n\nfirst\n00:00:00.000 --> 00:00:01.000 line:0\nText\n");
});

test("WebM WebVTT keeps identifiers and settings", async () => {
  const { subtitles } = await extract({ tracks: [{ number: 1, codecId: "D_WEBVTT/SUBTITLES" }], clusters: oneCue(["id\nalign:start\nText"]) });
  assert.equal(subtitles[0].text, "WEBVTT\n\nid\n00:00:00.000 --> 00:00:01.000 align:start\nText\n");
});

function indexedSpec({ declared, cued }) {
  const first = blockGroup({ track: 1, time: 0, frames: ["first"], duration: 500 });
  const second = blockGroup({ track: 1, time: 0, frames: ["second"], duration: 500 });
  const timecodeLengths = [0, 1000].map((time) => cluster(time).length - 12);
  return {
    tracks: [srtTrack],
    clusters: [cluster(0, first), cluster(1000, second)],
    cues: [0, 1].slice(0, cued).map((index) => ({ track: 1, cluster: index, relative: timecodeLengths[index] })),
    ...(declared === undefined ? {} : { tags: [frameCountTag(101, declared)] }),
  };
}

test("auto mode uses a verified index", async () => {
  const result = await extract(indexedSpec({ declared: 2, cued: 2 }));
  assert.equal(result.method, "index");
  assert.equal(result.subtitles[0].cueCount, 2);
});

for (const [label, spec] of [["an incomplete index", { declared: 2, cued: 1 }], ["missing statistics", { cued: 1 }]]) {
  test(`auto mode falls back to scanning for ${label}`, async () => {
    const result = await extract(indexedSpec(spec));
    assert.equal(result.method, "scan");
    assert.equal(result.subtitles[0].cueCount, 2);
  });
}

test("truncated files are reported", async () => {
  const whole = matroska({ tracks: [srtTrack], clusters: oneCue(["Hello"]) });
  const mkv = await openMkv(new Blob([whole.subarray(0, whole.length - 3)]));
  await rejectsWith(mkv.extract(), "CORRUPT_DATA");
});

test("garbage inside a cluster is reported", async () => {
  await rejectsWith(extract({ tracks: [srtTrack], clusters: [cluster(0, Buffer.alloc(16))] }), "CORRUPT_DATA");
});

test("non-Matroska input and bad options are rejected", async () => {
  await rejectsWith(openMkv(new Blob(["not a video"])), "NOT_MATROSKA");
  const mkv = await openMkv(blobOf({ tracks: [srtTrack], clusters: oneCue(["x"]) }));
  await rejectsWith(mkv.extract({ mode: "fast" }), "INVALID_OPTION");
  await rejectsWith(mkv.extract({ workers: -1 }), "INVALID_OPTION");
});

test("abort works before and while paused", async () => {
  const mkv = await openMkv(blobOf({ tracks: [srtTrack], clusters: oneCue(["x"]) }));
  await assert.rejects(mkv.extract({ signal: AbortSignal.abort() }), { name: "AbortError" });
  const pause = new PauseGate();
  pause.set(true);
  const controller = new AbortController();
  const pending = mkv.extract({ pause, signal: controller.signal });
  setImmediate(() => controller.abort());
  await assert.rejects(pending, { name: "AbortError" });
});

test("corrupted input never hangs or throws unexpected errors", async () => {
  const original = matroska(indexedSpec({ declared: 2, cued: 2 }));
  let seed = 1;
  const random = (limit) => (seed = (seed * 48271) % 2147483647) % limit;
  for (let round = 0; round < 3000; round++) {
    const mutated = Buffer.from(original);
    for (let change = 0; change <= random(4); change++) mutated[random(mutated.length)] = random(256);
    const input = new Blob([round % 5 ? mutated : mutated.subarray(0, random(mutated.length))]);
    try {
      await (await openMkv(input)).extract({ mode: ["auto", "scan", "sampled"][round % 3] });
    } catch (error) {
      assert.equal(error.name, "MkvSubsError", `round ${round}: ${error.stack}`);
    }
  }
});

const timedSource = (data) => ({ size: data.length, read: async (offset, length) => data.subarray(offset, offset + length) });

test("Buffer views from a byte source keep correct timestamps", async () => {
  const data = matroska({ tracks: [srtTrack], clusters: [cluster(0, blockGroup({ track: 1, time: 5007, frames: ["x"], duration: 1000 }))] });
  const { subtitles } = await (await openMkv(timedSource(data))).extract();
  assert.match(subtitles[0].text, /00:00:05,007 --> 00:00:06,007/);
});

for (const [label, damage] of [["zero bytes", Buffer.alloc(16)], ["an oversized element", Buffer.from([0xec, 0x40, 0xff])]]) {
  test(`${label} before the first cluster are reported`, async () => {
    await rejectsWith(extract({ tracks: [srtTrack], clusters: [damage, ...oneCue(["x"])] }), "CORRUPT_DATA");
  });
}

test("a Void element before the segment is accepted", async () => {
  const data = matroska({ tracks: [srtTrack], clusters: oneCue(["x"]) });
  const segment = data.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67]));
  const padded = Buffer.concat([data.subarray(0, segment), element(0xec, Buffer.alloc(8)), data.subarray(segment)]);
  assert.equal((await (await openMkv(new Blob([padded]))).extract()).subtitles[0].cueCount, 1);
});

test("long newline and NUL runs are handled in linear time", { timeout: 5000 }, async () => {
  const { subtitles } = await extract({ tracks: [srtTrack], clusters: oneCue([`a${"\n".repeat(500_000)}${"\0".repeat(500_000)}b`]) });
  assert.equal(subtitles[0].cueCount, 1);
});

test("ASS times are truncated and trailing newlines removed", async () => {
  const { subtitles } = await extract({
    tracks: [{ number: 1, codecId: "S_TEXT/ASS" }],
    clusters: [cluster(0, blockGroup({ track: 1, time: 1005, frames: ["0,0,Default,,0,0,0,,trail\r\n"], duration: 1004 }))],
  });
  assert.match(subtitles[0].text, /0:00:01\.00,0:00:02\.00,Default,,0,0,0,,trail\n$/);
});

test("BlockAdditions stored before the Block are preserved", async () => {
  const group = blockGroup({ track: 1, time: 0, frames: ["T"], duration: 500, addition: "line:0\nfirst\n" });
  const children = [];
  for (let offset = 9; offset < group.length;) {
    const idLength = group[offset] === 0x75 ? 2 : 1;
    const size = Number(group.readBigUInt64BE(offset + idLength) & 0x00ffffffffffffffn);
    children.push(group.subarray(offset, offset + idLength + 8 + size));
    offset += idLength + 8 + size;
  }
  const reordered = element(0xa0, children[1], children[0], children[2]);
  const { subtitles } = await extract({ tracks: [{ number: 1, codecId: "S_TEXT/WEBVTT" }], clusters: [cluster(0, reordered)] });
  assert.match(subtitles[0].text, /first\n00:00:00\.000 --> 00:00:00\.500 line:0\nT/);
});

test("abort settles while a source read is still pending", async () => {
  const data = matroska({ tracks: [srtTrack], clusters: oneCue(["x"]) });
  let hang = false;
  const mkv = await openMkv({ size: data.length, read: (offset, length) => (hang ? new Promise(() => {}) : timedSource(data).read(offset, length)) });
  hang = true;
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(mkv.extract({ signal: controller.signal }), { name: "AbortError" });
});

test("indexed reads report progress", async () => {
  const data = matroska(indexedSpec({ declared: 2, cued: 2 }));
  const progress = [];
  await (await openMkv(new Blob([data]))).extract({ workers: 0, onProgress: (fraction) => progress.push(fraction) });
  assert.deepEqual(progress, [0.5, 1]);
});

test("indexed reads issue no further requests after a source error", async () => {
  const entries = Array.from({ length: 100 }, (_, index) => cluster(0, blockGroup({ track: 1, time: index, frames: [`${index}`], duration: 1 })));
  const relative = cluster(0).length - 12;
  const data = matroska({ tracks: [srtTrack], clusters: entries, cues: entries.map((_, index) => ({ track: 1, cluster: index, relative })), tags: [frameCountTag(101, 100)] });
  const padded = timedSource(data);
  let reads = 0;
  let failAt = Infinity;
  const mkv = await openMkv({
    size: padded.size,
    read: async (offset, length) => {
      if (++reads === failAt) throw new Error("network");
      return padded.read(offset, length);
    },
  });
  failAt = reads + 5;
  await assert.rejects(mkv.extract(), /network/);
  const settled = reads;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(reads, settled);
});

test("an incomplete index is rejected before it moves the progress", async () => {
  const clusters = Array.from({ length: 40 }, (_, index) => cluster(1000 * (index + 1), simpleBlock({ track: 1, time: 0, frames: [`line ${index}`] })));
  const relative = clusters[0].indexOf(Buffer.from([0xa3])) - 12;
  const cues = Array.from({ length: 20 }, (_, index) => ({ track: 1, cluster: index, relative }));
  const progress = [];
  const mkv = await openMkv(blobOf({ tracks: [{ number: 1 }], clusters, cues, tags: [frameCountTag(101, 40)] }));
  const result = await mkv.extract({ workers: 0, onProgress: (fraction) => progress.push(fraction) });
  assert.equal(result.method, "scan");
  assert.equal(result.subtitles[0].cueCount, 40);
  assert.ok(progress[0] < 0.04, `progress started at ${progress[0]}`);
});
