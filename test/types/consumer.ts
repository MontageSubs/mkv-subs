import { type ByteSource, type ExtractionResult, openMkv, PauseGate, warmUpWorkers } from "mkv-subs";
import { openFileSource } from "mkv-subs/node";

export async function extractFile(path: string): Promise<ExtractionResult> {
  await warmUpWorkers();
  const source: ByteSource = await openFileSource(path);
  return (await openMkv(source)).extract({ pause: new PauseGate() });
}
