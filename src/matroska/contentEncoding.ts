import { MkvSubsError } from "../errors.js";
import { childElements, readUnsigned } from "./ebml.js";
import {
  CONTENT_COMPRESSION_ALGORITHM_ID, CONTENT_COMPRESSION_ID, CONTENT_COMPRESSION_SETTINGS_ID, CONTENT_ENCODING_ID,
  CONTENT_ENCODING_ORDER_ID, CONTENT_ENCODING_SCOPE_ID, CONTENT_ENCODING_TYPE_ID,
} from "./elementIds.js";

export interface ContentEncoding {
  order: number;
  scope: number;
  type: number;
  algorithm: number;
  settings: Uint8Array;
}

export const SCOPE_FRAMES = 1;
export const SCOPE_CODEC_PRIVATE = 2;

const SUPPORTED_SCOPES = SCOPE_FRAMES | SCOPE_CODEC_PRIVATE;
const TYPE_COMPRESSION = 0;
const TYPE_ENCRYPTION = 1;
const ALGORITHM_ZLIB = 0;
const ALGORITHM_HEADER_STRIPPING = 3;
const MAX_DECODED_BYTES = 16 * 1024 * 1024;

function parseEncoding(body: Uint8Array): ContentEncoding {
  const encoding: ContentEncoding = { order: 0, scope: SCOPE_FRAMES, type: TYPE_COMPRESSION, algorithm: ALGORITHM_ZLIB, settings: new Uint8Array(0) };
  for (const { id, data } of childElements(body)) {
    if (id === CONTENT_ENCODING_ORDER_ID) encoding.order = readUnsigned(data);
    else if (id === CONTENT_ENCODING_SCOPE_ID) encoding.scope = readUnsigned(data);
    else if (id === CONTENT_ENCODING_TYPE_ID) encoding.type = readUnsigned(data);
    else if (id === CONTENT_COMPRESSION_ID) {
      for (const detail of childElements(data)) {
        if (detail.id === CONTENT_COMPRESSION_ALGORITHM_ID) encoding.algorithm = readUnsigned(detail.data);
        else if (detail.id === CONTENT_COMPRESSION_SETTINGS_ID) encoding.settings = detail.data.slice();
      }
    }
  }
  return encoding;
}

export function parseContentEncodings(body: Uint8Array): ContentEncoding[] {
  return [...childElements(body)]
    .filter(({ id }) => id === CONTENT_ENCODING_ID)
    .map(({ data }) => parseEncoding(data))
    .sort((a, b) => b.order - a.order);
}

export function unsupportedEncodingOf(encodings: readonly ContentEncoding[]): "encrypted" | "compression" | null {
  if (encodings.some(({ type }) => type === TYPE_ENCRYPTION)) return "encrypted";
  const supported = encodings.every(({ type, scope, algorithm }) =>
    type === TYPE_COMPRESSION && !(scope & ~SUPPORTED_SCOPES) && (algorithm === ALGORITHM_ZLIB || algorithm === ALGORITHM_HEADER_STRIPPING));
  return supported ? null : "compression";
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (let step = await reader.read(); !step.done; step = await reader.read()) {
    total += step.value.length;
    if (total > MAX_DECODED_BYTES) {
      await reader.cancel();
      throw new MkvSubsError("DECODE_FAILED", "Decompressed data exceeds the size limit");
    }
    chunks.push(step.value);
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function prepend(prefix: Uint8Array, data: Uint8Array): Uint8Array {
  const restored = new Uint8Array(prefix.length + data.length);
  restored.set(prefix);
  restored.set(data, prefix.length);
  return restored;
}

export async function decodeContent(data: Uint8Array, encodings: readonly ContentEncoding[], scope: number): Promise<Uint8Array> {
  let decoded = data;
  for (const encoding of encodings) {
    if (!(encoding.scope & scope)) continue;
    if (encoding.algorithm === ALGORITHM_HEADER_STRIPPING) {
      decoded = prepend(encoding.settings, decoded);
      continue;
    }
    try {
      decoded = await inflate(decoded);
    } catch (error) {
      if (error instanceof MkvSubsError) throw error;
      throw new MkvSubsError("DECODE_FAILED", "Invalid zlib data", { cause: error });
    }
  }
  return decoded;
}
