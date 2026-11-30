const utf8 = new TextDecoder("utf-8");

function trimRun(text: string, character: string, fromStart: boolean): string {
  let start = 0;
  let end = text.length;
  while (fromStart && start < end && text[start] === character) start++;
  while (end > start && text[end - 1] === character) end--;
  return text.slice(start, end);
}

export const decodeUtf8 = (bytes: Uint8Array): string => trimRun(utf8.decode(bytes), "\0", false);

export const decodeText = (bytes: Uint8Array): string => decodeUtf8(bytes).replace(/\r\n?/g, "\n");

export const trimTrailingNewlines = (text: string): string => trimRun(text, "\n", false);

export const trimNewlines = (text: string): string => trimRun(text, "\n", true);
