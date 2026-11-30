import type { FileWindow } from "../source/fileWindow.js";

export const UNKNOWN_SIZE = -1;

export interface ElementHeader {
  id: number;
  size: number;
  headerLength: number;
}

export interface Vint {
  value: number;
  length: number;
  allOnes: boolean;
}

const MAX_ELEMENT_HEADER_BYTES = 12;
const MAX_ID_LENGTH = 4;
const BYTE_RANGE = 256;

const leadingZeroBits = (byte: number): number => Math.clz32(byte) - 24;

export function readVint(bytes: Uint8Array, offset: number): Vint | null {
  const first = bytes[offset];
  if (first === undefined || first === 0) return null;
  const length = leadingZeroBits(first) + 1;
  if (offset + length > bytes.length) return null;
  const markerMask = 0xff >> length;
  let value = first & markerMask;
  let allOnes = value === markerMask;
  for (let index = 1; index < length; index++) {
    const byte = bytes[offset + index]!;
    value = value * BYTE_RANGE + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return { value, length, allOnes };
}

export function readElementHeader(bytes: Uint8Array, offset: number): ElementHeader | null {
  const first = bytes[offset];
  if (first === undefined || first === 0) return null;
  const idLength = leadingZeroBits(first) + 1;
  if (idLength > MAX_ID_LENGTH || offset + idLength > bytes.length) return null;
  const id = readUnsigned(bytes.subarray(offset, offset + idLength));
  const size = readVint(bytes, offset + idLength);
  if (!size) return null;
  return { id, size: size.allOnes ? UNKNOWN_SIZE : size.value, headerLength: idLength + size.length };
}

export async function readHeaderAt(window: FileWindow, offset: number): Promise<ElementHeader | null> {
  return readElementHeader(await window.read(offset, MAX_ELEMENT_HEADER_BYTES), 0);
}

export function readUnsigned(bytes: Uint8Array): number {
  let value = 0;
  for (const byte of bytes) value = value * BYTE_RANGE + byte;
  return value;
}

export function readUnsignedText(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value.toString();
}

export function* childElements(body: Uint8Array): Generator<{ id: number; data: Uint8Array }> {
  let offset = 0;
  while (offset < body.length) {
    const header = readElementHeader(body, offset);
    if (!header || header.size === UNKNOWN_SIZE) return;
    const start = offset + header.headerLength;
    const end = Math.min(body.length, start + header.size);
    yield { id: header.id, data: body.subarray(start, end) };
    offset = end;
  }
}
