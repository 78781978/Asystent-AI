/**
 * Trwała kolejka w PostgreSQL: lease + heartbeat + retry z backoff/jitter + dead-letter + per-user concurrency.
 * Worker używa połączenia systemowego (bez RLS) — każdy handler ponownie waliduje właściciela danych.
 */
import type pg from "pg";

export interface Job {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  user_id: string | null;
  workspace_id: string | null;
  attempts: number;
  max_attempts: number;
  run_at: Date;
}

export const LEASE_SECONDS = 60;

export async function recoverExpiredLeases(pool: pg.Pool, now: Date): Promise<number> {
  const r = await pool.query(
    `update public.job_queue set status = case when attempts >= max_attempts then 'dead' else 'queued' end,
            locked_by = null, lease_until = null, run_at = $1, last_error = coalesce(last_error, '') || ' [lease expired]'
      where status = 'running' and lease_until < $1`,
    [now],
  );
  return r.rowCount ?? 0;
}

export async function claimJobs(pool: pg.Pool, workerId: string, now: Date, limit = 10): Promise<Job[]> {
  const r = await pool.query<Job>(
    `update public.job_queue j
        set status = 'running', locked_by = $1, lease_until = $2::timestamptz + make_interval(secs => $4), heartbeat_at = $2, attempts = attempts + 1
      where j.id in (
        select q.id from public.job_queue q
         where q.status = 'queued' and q.run_at <= $2
           and not exists (select 1 from public.job_queue r where r.user_id = q.user_id and r.kind = q.kind and r.status = 'running')
         order by q.priority, q.run_at
         limit $3
         for update skip locked)
      returning j.id, j.kind, j.payload, j.user_id, j.workspace_id, j.attempts, j.max_attempts, j.run_at`,
    [workerId, now, limit, LEASE_SECONDS],
  );
  return r.rows;
}

export async function heartbeat(pool: pg.Pool, jobId: string, workerId: string, now: Date): Promise<void> {
  await pool.query(`update public.job_queue set heartbeat_at = $3, lease_until = $3::timestamptz + make_interval(secs => $4) where id = $1 and locked_by = $2 and status = 'running'`, [jobId, workerId, now, LEASE_SECONDS]);
}

export async function completeJob(pool: pg.Pool, jobId: string, workerId: string): Promise<void> {
  await pool.query(`update public.job_queue set status = 'succeeded', locked_by = null, lease_until = null where id = $1 and locked_by = $2`, [jobId, workerId]);
}

/** Backoff wykładniczy z jitterem: 30s, 60s, 120s… max 1h. */
export function nextRetryDelayMs(attempts: number, random = Math.random): number {
  const base = Math.min(3_600_000, 30_000 * 2 ** Math.max(0, attempts - 1));
  return Math.round(base * (0.8 + random() * 0.4));
}

export async function failJob(pool: pg.Pool, job: Job, workerId: string, error: string, now: Date, retryable = true): Promise<"queued" | "dead"> {
  const dead = !retryable || job.attempts >= job.max_attempts;
  const runAt = new Date(now.getTime() + nextRetryDelayMs(job.attempts));
  await pool.query(
    `update public.job_queue set status = $3, locked_by = null, lease_until = null, last_error = $4, run_at = $5 where id = $1 and locked_by = $2`,
    [job.id, workerId, dead ? "dead" : "queued", error.slice(0, 500), runAt],
  );
  return dead ? "dead" : "queued";
}
