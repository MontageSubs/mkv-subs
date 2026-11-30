import { corrupt } from "../errors.js";
import { readVint } from "./ebml.js";

const LACING_MASK = 0x06;
const XIPH_LACING = 0x02;
const FIXED_LACING = 0x04;
const EBML_LACING = 0x06;
const XIPH_CONTINUATION = 0xff;

interface LaceSizes {
  sizes: number[];
  dataStart: number;
}

function xiphSizes(payload: Uint8Array, count: number, position: number): LaceSizes {
  let cursor = 1;
  const sizes: number[] = [];
  for (let frame = 0; frame < count - 1; frame++) {
    let size = 0;
    let byte: number | undefined;
    do {
      byte = payload[cursor++];
      if (byte === undefined) throw corrupt("Broken Xiph lacing", position);
      size += byte;
    } while (byte === XIPH_CONTINUATION);
    sizes.push(size);
  }
  return { sizes, dataStart: cursor };
}

function ebmlSizes(payload: Uint8Array, count: number, position: number): LaceSizes {
  let cursor = 1;
  const sizes: number[] = [];
  for (let frame = 0; frame < count - 1; frame++) {
    const vint = readVint(payload, cursor);
    if (!vint) throw corrupt("Broken EBML lacing", position);
    cursor += vint.length;
    const previous = sizes[frame - 1];
    sizes.push(previous === undefined ? vint.value : previous + vint.value - (2 ** (7 * vint.length - 1) - 1));
  }
  return { sizes, dataStart: cursor };
}

function fixedSizes(payload: Uint8Array, count: number, position: number): LaceSizes {
  const total = payload.length - 1;
  if (total % count) throw corrupt("Broken fixed-size lacing", position);
  return { sizes: new Array<number>(count - 1).fill(total / count), dataStart: 1 };
}

const SIZE_READERS = new Map([[XIPH_LACING, xiphSizes], [EBML_LACING, ebmlSizes], [FIXED_LACING, fixedSizes]]);

export function splitLacedFrames(payload: Uint8Array, flags: number, position: number): Uint8Array[] {
  const readSizes = SIZE_READERS.get(flags & LACING_MASK);
  if (!readSizes) return [payload];
  if (!payload.length) throw corrupt("Missing lace header", position);
  const count = payload[0]! + 1;
  const laced = readSizes(payload, count, position);
  const frames: Uint8Array[] = [];
  let cursor = laced.dataStart;
  for (const size of laced.sizes) {
    if (size < 0 || cursor + size > payload.length) throw corrupt("Laced frame exceeds its block", position);
    frames.push(payload.subarray(cursor, cursor + size));
    cursor += size;
  }
  frames.push(payload.subarray(cursor));
  return frames;
}
