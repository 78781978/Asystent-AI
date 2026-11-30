import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { MockPushSender } from "../src/push.js";
import { runCycle } from "../src/runner.js";
import { nextOccurrence, runDayPlanBriefing, type WorkerDeps } from "../src/handlers.js";
import { claimJobs, nextRetryDelayMs } from "../src/queue.js";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/vero_test" });
afterAll(async () => { await pool.end(); });

let n = 0;
async function user(withDevice = true): Promise<{ userId: string; ws: string; token: string }> {
  n += 1;
  const u = (await pool.query<{ id: string }>(`insert into auth.users (email) values ($1) returning id`, [`w${n}-${Date.now()}@t.local`])).rows[0]!;
  const ws = (await pool.query<{ id: string }>(`select id from public.workspaces where owner_id = $1`, [u.id])).rows[0]!;
  const token = `ExponentPushToken[test-${n}-${Date.now()}]`;
  if (withDevice) await pool.query(`insert into public.devices (user_id, platform, push_token, push_provider, notifications_permission) values ($1,'ios',$2,'expo','granted')`, [u.id, token]);
  return { userId: u.id, ws: ws.id, token };
}
async function reminder(u: { userId: string; ws: string }, at: string, extra: { recurrence?: string; sensitive?: boolean } = {}) {
  return (await pool.query<{ id: string }>(
    `insert into public.reminders (workspace_id, user_id, title, remind_at, timezone, recurrence_rule, sensitive) values ($1,$2,'Zadzwoń do księgowej',$3,'Europe/Warsaw',$4,$5) returning id`,
    [u.ws, u.userId, at, extra.recurrence ?? null, extra.sensitive ?? false],
  )).rows[0]!.id;
}
function deps(push = new MockPushSender(), id = "test-worker"): WorkerDeps & { push: MockPushSender } {
  return { pool, push, workerId: id, log: () => undefined };
}

beforeAll(async () => {
  // izolacja od danych innych pakietów testowych: wyczyść kolejkę
  await pool.query(`update public.job_queue set status = 'cancelled' where status in ('queued','running')`);
});

describe("worker: przypomnienia", () => {
  it("A15 (część serwerowa): wysyła push o czasie, deduplikuje, nie wysyła przed czasem", async () => {
    const u = await user();
    const id = await reminder(u, "2026-12-01T10:00:00+01:00");
    const d = deps();
    const early = await runCycle(d, new Date("2026-12-01T08:59:00Z"));
    expect(early.processed.filter((p) => p.kind === "reminder.dispatch")).toHaveLength(0);
    const r = await runCycle(d, new Date("2026-12-01T09:00:05Z"));
    expect(r.processed.find((p) => p.kind === "reminder.dispatch")?.result).toBe("sent");
    expect(d.push.sent).toHaveLength(1);
    expect(d.push.sent[0]).toMatchObject({ to: u.token, body: "Zadzwoń do księgowej" });
    // ponowny cykl nie wysyła drugi raz
    await runCycle(d, new Date("2026-12-01T09:01:00Z"));
    expect(d.push.sent).toHaveLength(1);
    const occ = (await pool.query(`select status from public.reminder_occurrences where reminder_id = $1`, [id])).rows;
    expect(occ).toEqual([{ status: "sent" }]);
  });

  it("anulowane przypomnienie nie jest wysyłane", async () => {
    const u = await user();
    const id = await reminder(u, "2026-12-01T11:00:00+01:00");
    await pool.query(`update public.reminders set status = 'cancelled' where id = $1`, [id]);
    const d = deps();
    await runCycle(d, new Date("2026-12-01T10:30:00Z"));
    expect(d.push.sent.filter((m) => m.to === u.token)).toHaveLength(0);
  });

  it("brak urządzenia => status no_device (aplikacja pokazuje przypomnienie w środku)", async () => {
    const u = await user(false);
    const id = await reminder(u, "2026-12-01T12:00:00+01:00");
    await runCycle(deps(), new Date("2026-12-01T11:00:30Z"));
    const occ = (await pool.query(`select status from public.reminder_occurrences where reminder_id = $1`, [id])).rows[0];
    expect(occ.status).toBe("no_device");
  });

  it("dane wrażliwe nie trafiają na ekran blokady domyślnie", async () => {
    const u = await user();
    await reminder(u, "2026-12-01T13:00:00+01:00", { sensitive: true });
    const d = deps();
    await runCycle(d, new Date("2026-12-01T12:00:30Z"));
    const m = d.push.sent.find((x) => x.to === u.token)!;
    expect(m.body).not.toContain("księgowej");
  });

  it("cykliczne: kolejne wystąpienie planowane w strefie użytkownika", async () => {
    const u = await user();
    const id = await reminder(u, "2026-12-01T14:00:00+01:00", { recurrence: "daily" });
    await runCycle(deps(), new Date("2026-12-01T13:00:30Z"));
    const r = (await pool.query<{ remind_at: Date }>(`select remind_at from public.reminders where id = $1`, [id])).rows[0]!;
    expect(r.remind_at.toISOString()).toBe("2026-12-02T13:00:00.000Z");
    const jobs = (await pool.query(`select status from public.job_queue where payload->>'reminder_id' = $1 order by created_at`, [id])).rows.map((x) => x.status);
    expect(jobs).toEqual(["succeeded", "queued"]);
  });

  it("awaria usługi push => retry z backoff, potem dead-letter", async () => {
    const u = await user();
    const id = await reminder(u, "2026-12-01T15:00:00+01:00");
    const d = deps();
    await pool.query(`update public.job_queue set max_attempts = 2 where payload->>'reminder_id' = $1`, [id]);
    d.push.failNext = 5;
    const t0 = new Date("2026-12-01T14:00:10Z");
    const r1 = await runCycle(d, t0);
    expect(r1.processed.find((p) => p.kind === "reminder.dispatch")?.result).toBe("failed:queued");
    const job = (await pool.query<{ run_at: Date; status: string }>(`select run_at, status from public.job_queue where payload->>'reminder_id' = $1`, [id])).rows[0]!;
    expect(job.run_at.getTime()).toBeGreaterThan(t0.getTime());
    const r2 = await runCycle(d, new Date(t0.getTime() + 3_600_000));
    expect(r2.processed.find((p) => p.kind === "reminder.dispatch")?.result).toBe("failed:dead");
    // notyfikacja nie została zduplikowana mimo ponowień (rollback transakcji)
    const notifs = (await pool.query(`select 1 from public.notifications where user_id = $1`, [u.userId])).rows;
    expect(notifs).toHaveLength(0);
  });

  it("odzyskiwanie po awarii workera: wygasły lease wraca do kolejki", async () => {
    const u = await user();
    const id = await reminder(u, "2026-12-01T16:00:00+01:00");
    const t = new Date("2026-12-01T15:00:10Z");
    const crashed = await claimJobs(pool, "crashed-worker", t, 50);
    expect(crashed.some((j) => j.payload.reminder_id === id)).toBe(true);
    const d = deps(new MockPushSender(), "healthy-worker");
    await runCycle(d, new Date(t.getTime() + 30_000)); // lease jeszcze ważny
    expect(d.push.sent.filter((m) => m.to === u.token)).toHaveLength(0);
    const r = await runCycle(d, new Date(t.getTime() + 120_000)); // lease wygasł
    expect(r.recovered).toBeGreaterThanOrEqual(1);
    const r2 = await runCycle(d, new Date(t.getTime() + 121_000));
    expect([...r.processed, ...r2.processed].some((p) => p.result === "sent")).toBe(true);
    expect(d.push.sent.filter((m) => m.to === u.token)).toHaveLength(1);
  });

  it("nieważny token push jest odwoływany (rotacja tokenów)", async () => {
    const u = await user();
    await reminder(u, "2026-12-01T17:00:00+01:00");
    const d = deps();
    d.push.invalidTokens.add(u.token);
    await runCycle(d, new Date("2026-12-01T16:00:10Z"));
    const dev = (await pool.query(`select revoked_at, push_token from public.devices where user_id = $1`, [u.userId])).rows[0];
    expect(dev.revoked_at).not.toBeNull();
    expect(dev.push_token).toBeNull();
  });
});

describe("worker: automatyzacja plan dnia", () => {
  it("uruchamia się raz w oknie czasu, pomija przy STOP ALL, dry-run bez efektów ubocznych", async () => {
    const u = await user();
    await pool.query(`insert into public.tasks (workspace_id, user_id, title, due_at, due_timezone) values ($1,$2,'Wysłać ofertę','2026-12-02T15:00:00+01:00','Europe/Warsaw')`, [u.ws, u.userId]);
    const wf = (await pool.query<{ id: string }>(`insert into public.workflows (workspace_id, user_id, name, status, timezone) values ($1,$2,'Plan dnia','active','Europe/Warsaw') returning id`, [u.ws, u.userId])).rows[0]!;
    await pool.query(`insert into public.workflow_versions (workflow_id, user_id, workspace_id, version, definition) values ($1,$2,$3,1,$4)`, [wf.id, u.userId, u.ws, JSON.stringify({ trigger: { type: "schedule", time: "08:00", days: [1, 2, 3, 4, 5] } })]);
    const d = deps();
    const dry = await runDayPlanBriefing(d, { userId: u.userId, workspaceId: u.ws, timezone: "Europe/Warsaw", now: new Date("2026-12-02T07:05:00Z"), workflowRunId: null, dryRun: true });
    expect(dry).toMatchObject({ dry_run: true, tasks: 1 });
    expect(d.push.sent).toHaveLength(0);
    expect((await pool.query(`select 1 from public.notifications where user_id = $1`, [u.userId])).rows).toHaveLength(0);

    await runCycle(d, new Date("2026-12-02T07:05:00Z")); // 08:05 Warszawa (środa)
    await runCycle(d, new Date("2026-12-02T07:06:00Z"));
    const sent = d.push.sent.filter((m) => m.to === u.token);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain("Wysłać ofertę");
    expect(sent[0]!.body).toContain("niedostępne"); // brak danych pogodowych zgłoszony, nie zmyślony

    await pool.query(`update public.agent_controls set stopped = true where user_id = $1`, [u.userId]);
    await runCycle(d, new Date("2026-12-03T07:05:00Z"));
    expect(d.push.sent.filter((m) => m.to === u.token)).toHaveLength(1);
  });
});

describe("czyste funkcje", () => {
  it("nextOccurrence: dni robocze, DST", () => {
    // piątek 2026-12-04 9:00 => poniedziałek 7 grudnia
    expect(nextOccurrence(new Date("2026-12-04T08:00:00Z"), "Europe/Warsaw", "weekdays", new Date("2026-12-04T08:00:01Z"))!.toISOString()).toBe("2026-12-07T08:00:00.000Z");
    // codziennie 9:00 przez zmianę czasu 29.03.2026 => 9:00 czasu lokalnego (07:00Z)
    expect(nextOccurrence(new Date("2026-03-28T08:00:00Z"), "Europe/Warsaw", "daily", new Date("2026-03-28T08:00:01Z"))!.toISOString()).toBe("2026-03-29T07:00:00.000Z");
  });
  it("backoff rośnie wykładniczo z jitterem i limitem", () => {
    expect(nextRetryDelayMs(1, () => 0.5)).toBe(30_000);
    expect(nextRetryDelayMs(3, () => 0.5)).toBe(120_000);
    expect(nextRetryDelayMs(30, () => 0.5)).toBe(3_600_000);
  });
});
