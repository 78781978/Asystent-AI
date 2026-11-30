import pg from "pg";
import { hostname } from "node:os";
import { ExpoPushSender, MockPushSender } from "./push.js";
import { runCycle } from "./runner.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const mode = process.env.PUSH_MODE ?? "expo"; // "expo" | "mock"
const pool = new pg.Pool({ connectionString: url, max: 5 });
const push = mode === "mock" ? new MockPushSender() : new ExpoPushSender(process.env.EXPO_ACCESS_TOKEN);
const workerId = `${hostname()}:${process.pid}`;
// Logi strukturalne bez treści użytkownika (spec §58).
const log = (msg: string, meta: Record<string, unknown> = {}) => console.warn(JSON.stringify({ ts: new Date().toISOString(), msg, worker: workerId, ...meta }));

let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { stopping = true; });

log("worker.started", { push: push.name });
while (!stopping) {
  try {
    const r = await runCycle({ pool, push, workerId, log }, new Date());
    if (!r.processed.length) await new Promise((res) => setTimeout(res, 2000));
  } catch (e) {
    log("worker.cycle_error", { error: (e as Error).message });
    await new Promise((res) => setTimeout(res, 5000));
  }
}
await pool.end();
log("worker.stopped");
