import { deflateSync } from "node:zlib";

const bytes = (...parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));

const idBytes = (id) => Buffer.from(id.toString(16).padStart(id.toString(16).length + (id.toString(16).length % 2), "0"), "hex");

export function vint(value, length) {
  let size = length ?? 1;
  while (!length && value >= 2 ** (7 * size) - 1) size++;
  const encoded = Buffer.alloc(size);
  let rest = value;
  for (let index = size - 1; index >= 0; index--) {
    encoded[index] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  encoded[0] |= 0x80 >> (size - 1);
  return encoded;
}

export const element = (id, ...children) => {
  const body = bytes(...children);
  return bytes(idBytes(id), vint(body.length, 8), body);
};

export function uint(id, value) {
  let hex = BigInt(value).toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  return element(id, Buffer.from(hex, "hex"));
}

export const string = (id, value) => element(id, Buffer.from(value, "utf8"));

export function trackEntry({ number, codecId = "S_TEXT/UTF8", uid = number + 100, type = 0x11, codecPrivate, defaultDurationNs, encodings }) {
  return element(0xae,
    uint(0xd7, number), uint(0x73c5, uid), uint(0x83, type), string(0x86, codecId),
    ...(codecPrivate ? [element(0x63a2, codecPrivate)] : []),
    ...(defaultDurationNs ? [uint(0x23e383, defaultDurationNs)] : []),
    ...(encodings ? [element(0x6d80, ...encodings)] : []));
}

export function encoding({ order = 0, scope = 1, type = 0, algorithm = 0, settings }) {
  return element(0x6240, uint(0x5031, order), uint(0x5032, scope), uint(0x5033, type),
    ...(type === 0 ? [element(0x5034, uint(0x4254, algorithm), ...(settings ? [element(0x4255, settings)] : []))] : []));
}

export const zlib = (text) => deflateSync(Buffer.from(text));

function laceHeader(lacing, frames) {
  const sizes = frames.slice(0, -1).map((frame) => frame.length);
  const count = [frames.length - 1];
  if (lacing === "xiph") return bytes(count, ...sizes.map((size) => [...Array(Math.floor(size / 255)).fill(255), size % 255]));
  if (lacing === "ebml") {
    const differences = sizes.slice(1).map((size, index) => vint(size - sizes[index] + 8191, 2));
    return bytes(count, vint(sizes[0]), ...differences);
  }
  return bytes(count);
}

const LACING_FLAGS = { xiph: 0x02, fixed: 0x04, ebml: 0x06 };

export function block(id, { track, time, frames, lacing }) {
  const payloads = frames.map((frame) => Buffer.from(frame));
  const head = Buffer.alloc(3);
  head.writeInt16BE(time);
  head[2] = (id === 0xa3 ? 0x80 : 0) | (LACING_FLAGS[lacing] ?? 0);
  return element(id, vint(track), head, ...(lacing ? [laceHeader(lacing, payloads)] : []), ...payloads);
}

export const simpleBlock = (options) => block(0xa3, options);

export function blockGroup({ duration, addition, ...options }) {
  return element(0xa0, block(0xa1, options),
    ...(addition === undefined ? [] : [element(0x75a1, element(0xa6, uint(0xee, 1), element(0xa5, Buffer.from(addition))))]),
    ...(duration === undefined ? [] : [uint(0x9b, duration)]));
}

export const cluster = (time, ...blocks) => element(0x1f43b675, uint(0xe7, time), ...blocks);

export const frameCountTag = (uid, frames) =>
  element(0x7373, element(0x63c0, uint(0x63c5, uid)), element(0x67c8, string(0x45a3, "NUMBER_OF_FRAMES"), string(0x4487, String(frames))));

const fixedUint = (id, value) => {
  const body = Buffer.alloc(8);
  body.writeBigUInt64BE(BigInt(value));
  return element(id, body);
};

export function matroska({ tracks, clusters, cues, tags }) {
  const header = element(0x1a45dfa3, string(0x4282, "matroska"), uint(0x4287, 4), uint(0x4285, 2));
  const info = element(0x1549a966, uint(0x2ad7b1, 1_000_000), string(0x4d80, "test"), string(0x5741, "test"));
  const tracksElement = element(0x1654ae6b, ...tracks.map(trackEntry));
  const tagsElement = tags ? element(0x1254c367, ...tags) : Buffer.alloc(0);
  const prefix = bytes(info, tracksElement, tagsElement);
  const clusterOffsets = [];
  let offset = prefix.length;
  const cuesLength = (entries) => cuesElement(entries, () => 0).length;
  const cuesElement = (entries, positionOf) => element(0x1c53bb6b, ...entries.map((cue) =>
    element(0xbb, uint(0xb3, 0), element(0xb7, uint(0xf7, cue.track), fixedUint(0xf1, positionOf(cue)), fixedUint(0xf0, cue.relative)))));
  if (cues) offset += cuesLength(cues);
  for (const item of clusters) {
    clusterOffsets.push(offset);
    offset += item.length;
  }
  const body = bytes(prefix, cues ? cuesElement(cues, (cue) => clusterOffsets[cue.cluster]) : [], ...clusters);
  return bytes(header, element(0x18538067, body));
}

export const blobOf = (spec) => new Blob([matroska(spec)]);
