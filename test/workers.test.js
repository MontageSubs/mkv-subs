import assert from "node:assert/strict";
import { after, test } from "node:test";
import { openMkv, PauseGate } from "../dist/index.js";
import { blobOf, blockGroup, cluster } from "./helpers/matroska.js";
import { installThreadWorker } from "./helpers/threadWorker.js";

const threads = installThreadWorker();
after(() => threads.terminateAll());

const spec = { tracks: [{ number: 1 }], clusters: Array.from({ length: 50 }, (_, index) => cluster(index * 100, blockGroup({ track: 1, time: 0, frames: [`cue ${index}`], duration: 50 }))) };

test("worker reads match reads on the current thread", async () => {
  const mkv = await openMkv(blobOf(spec));
  const expected = await mkv.extract({ workers: 0 });
  assert.equal(threads.started, 0);
  assert.deepEqual(await mkv.extract({ workers: 2 }), expected);
  assert.ok(threads.started > 0);
});

test("worker reads can be paused and aborted", async () => {
  const mkv = await openMkv(blobOf(spec));
  const pause = new PauseGate();
  pause.set(true);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  await assert.rejects(mkv.extract({ workers: 2, pause, signal: controller.signal }), { name: "AbortError" });
});

test("worker errors keep their code", async () => {
  const mkv = await openMkv(blobOf({ ...spec, clusters: [cluster(0, Buffer.alloc(16))] }));
  await assert.rejects(mkv.extract({ workers: 2 }), { name: "MkvSubsError", code: "CORRUPT_DATA" });
});
