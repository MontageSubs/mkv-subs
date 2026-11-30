import { corrupt } from "../errors.js";
import type { ByteSource } from "./byteSource.js";
import type { PauseGate } from "./pauseGate.js";

export interface ReadControl {
  signal?: AbortSignal | undefined;
  pause?: PauseGate | undefined;
}

const EMPTY = new Uint8Array(0);
const MIN_READ_BYTES = 16 * 1024;
const MAX_READ_BYTES = 8 * 1024 * 1024;
const SEQUENTIAL_GAP_BYTES = 8 * 1024;

function abortable<T>(pending: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export class FileWindow {
  private bytes: Uint8Array = EMPTY;
  private origin = 0;
  private readSize = MIN_READ_BYTES;

  constructor(readonly source: ByteSource, readonly control: ReadControl = {}) {}

  get size(): number {
    return this.source.size;
  }

  fork(): FileWindow {
    return new FileWindow(this.source, this.control);
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    if (offset < 0 || offset >= this.size || length <= 0) return EMPTY;
    const end = Math.min(this.size, offset + length);
    if (offset < this.origin || end > this.origin + this.bytes.length) await this.load(offset, end - offset);
    return this.bytes.subarray(offset - this.origin, end - this.origin);
  }

  async readExact(offset: number, length: number): Promise<Uint8Array> {
    const bytes = await this.read(offset, length);
    if (bytes.length !== length) throw corrupt("Unexpected end of data", offset);
    return bytes;
  }

  private async load(offset: number, length: number): Promise<void> {
    await this.control.pause?.wait(this.control.signal);
    this.control.signal?.throwIfAborted();
    const gap = offset - (this.origin + this.bytes.length);
    this.readSize = gap >= 0 && gap <= SEQUENTIAL_GAP_BYTES ? Math.min(MAX_READ_BYTES, this.readSize * 2) : MIN_READ_BYTES;
    const readLength = Math.min(this.size - offset, Math.max(this.readSize, length));
    const bytes = await abortable(this.source.read(offset, readLength, this.control.signal), this.control.signal);
    if (bytes.length < length) throw corrupt("Source returned fewer bytes than requested", offset);
    this.bytes = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.origin = offset;
  }
}
