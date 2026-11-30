const MS_PER_SECOND = 1_000;
const CENTIS_PER_SECOND = 100;

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

const clock = (totalSeconds: number, hourWidth: number): string =>
  `${pad(Math.floor(totalSeconds / 3600), hourWidth)}:${pad(Math.floor((totalSeconds % 3600) / 60), 2)}:${pad(totalSeconds % 60, 2)}`;

function formatMillis(ms: number, separator: string): string {
  const total = Math.max(0, Math.round(ms));
  return `${clock(Math.floor(total / MS_PER_SECOND), 2)}${separator}${pad(total % MS_PER_SECOND, 3)}`;
}

export const srtTimestamp = (ms: number): string => formatMillis(ms, ",");

export const vttTimestamp = (ms: number): string => formatMillis(ms, ".");

export function assTimestamp(ms: number): string {
  const centis = Math.floor(Math.max(0, ms) / 10);
  return `${clock(Math.floor(centis / CENTIS_PER_SECOND), 1)}.${pad(centis % CENTIS_PER_SECOND, 2)}`;
}
