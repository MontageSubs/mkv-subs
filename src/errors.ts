export type MkvSubsErrorCode =
  | "NOT_MATROSKA"
  | "CORRUPT_DATA"
  | "TRACK_NOT_FOUND"
  | "UNSUPPORTED_TRACK"
  | "DECODE_FAILED"
  | "INVALID_OPTION";

export class MkvSubsError extends Error {
  override readonly name = "MkvSubsError";

  constructor(readonly code: MkvSubsErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

export const corrupt = (detail: string, offset: number): MkvSubsError => new MkvSubsError("CORRUPT_DATA", `${detail} at byte ${offset}`);
