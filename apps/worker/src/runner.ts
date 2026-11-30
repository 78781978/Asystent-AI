import { claimJobs, completeJob, failJob, heartbeat, recoverExpiredLeases, type Job } from "./queue.js";
import { handleReminderDispatch, scheduleWorkflows, NonRetryableError, type WorkerDeps } from "./handlers.js";

const HANDLERS: Record<string, (deps: WorkerDeps, job: Job, now: Date) => Promise<string>> = {
  "reminder.dispatch": handleReminderDispatch,
};

/** Jeden cykl workera — wydzielony dla testów deterministycznych (wstrzykiwany czas). */
export async function runCycle(deps: WorkerDeps, now: Date): Promise<{ recovered: number; processed: Array<{ id: string; kind: string; result: string }>; workflows: number }> {
  const recovered = await recoverExpiredLeases(deps.pool, now);
  const workflows = await scheduleWorkflows(deps, now);
  const jobs = await claimJobs(deps.pool, deps.workerId, now, 20);
  const processed: Array<{ id: string; kind: string; result: string }> = [];
  for (const job of jobs) {
    const hb = setInterval(() => void heartbeat(deps.pool, job.id, deps.workerId, new Date()).catch(() => undefined), 20_000);
    try {
      const handler = HANDLERS[job.kind];
      if (!handler) throw new NonRetryableError(`no_handler:${job.kind}`);
      const result = await handler(deps, job, now);
      await completeJob(deps.pool, job.id, deps.workerId);
      processed.push({ id: job.id, kind: job.kind, result });
      deps.log("job.succeeded", { job_id: job.id, kind: job.kind, result });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "unknown";
      const state = await failJob(deps.pool, job, deps.workerId, msg, now, !(e instanceof NonRetryableError));
      processed.push({ id: job.id, kind: job.kind, result: `failed:${state}` });
      deps.log("job.failed", { job_id: job.id, kind: job.kind, state, attempts: job.attempts });
    } finally {
      clearInterval(hb);
    }
  }
  return { recovered, processed, workflows };
}
