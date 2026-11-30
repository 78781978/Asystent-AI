import type pg from "pg";
import { DateTime } from "luxon";
import type { Job } from "./queue.js";
import type { PushSender } from "./push.js";

export interface WorkerDeps {
  pool: pg.Pool;
  push: PushSender;
  workerId: string;
  log: (msg: string, meta?: Record<string, unknown>) => void;
}

export class NonRetryableError extends Error {}

async function withTx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** Następne wystąpienie przypomnienia cyklicznego w strefie użytkownika (DST-safe). */
export function nextOccurrence(currentIso: Date, timezone: string, rule: string, now: Date): Date | null {
  let dt = DateTime.fromJSDate(currentIso, { zone: timezone });
  const step = () => {
    switch (rule) {
      case "daily": return dt.plus({ days: 1 });
      case "weekly": return dt.plus({ weeks: 1 });
      case "monthly": return dt.plus({ months: 1 });
      case "yearly": return dt.plus({ years: 1 });
      case "weekdays": {
        let n = dt.plus({ days: 1 });
        while (n.weekday > 5) n = n.plus({ days: 1 });
        return n;
      }
      default: return null;
    }
  };
  for (let i = 0; i < 1000; i++) {
    const n = step();
    if (!n) return null;
    dt = n;
    if (dt.toJSDate() > now) return dt.toJSDate();
  }
  return null;
}

function inQuietHours(now: Date, tz: string, start: string | null, end: string | null): boolean {
  if (!start || !end) return false;
  const local = DateTime.fromJSDate(now, { zone: tz }).toFormat("HH:mm");
  return start <= end ? local >= start && local < end : local >= start || local < end;
}

interface Delivery { status: "sent" | "no_device" | "suppressed"; tickets: number }

/** Dostarcza powiadomienie do aktywnych urządzeń; usuwa nieważne tokeny. Rzuca przy awarii usługi (retry). */
async function deliver(deps: WorkerDeps, c: pg.PoolClient, n: { userId: string; notificationId: string; title: string; body: string; data: Record<string, unknown>; category: string }): Promise<Delivery> {
  const devices = await c.query<{ id: string; push_token: string }>(
    `select id, push_token from public.devices where user_id = $1 and revoked_at is null and push_token is not null and notifications_permission = 'granted'`,
    [n.userId],
  );
  if (!devices.rows.length) return { status: "no_device", tickets: 0 };
  const tickets = await deps.push.send(devices.rows.map((d) => ({ to: d.push_token, title: n.title, body: n.body, data: { ...n.data, notification_id: n.notificationId }, categoryId: n.category })));
  for (const t of tickets) {
    if (!t.ok && t.error === "DeviceNotRegistered") {
      await c.query(`update public.devices set revoked_at = now(), push_token = null where push_token = $1`, [t.token]);
    }
  }
  await c.query(`update public.notifications set status = $2, sent_at = now(), provider_receipt = $3 where id = $1`, [
    n.notificationId, tickets.some((t) => t.ok) ? "sent" : "failed", JSON.stringify({ provider: deps.push.name, tickets }),
  ]);
  await c.query(`insert into public.usage_events (user_id, kind, provider, quantity, cost_is_estimate) values ($1,'push',$2,$3,true)`, [n.userId, deps.push.name, tickets.length]);
  if (!tickets.some((t) => t.ok)) {
    if (tickets.every((t) => t.error === "DeviceNotRegistered")) return { status: "no_device", tickets: 0 };
    throw new Error(`push_rejected:${tickets.map((t) => t.error).join(",")}`);
  }
  return { status: "sent", tickets: tickets.length };
}

/**
 * reminder.dispatch — deduplikacja po reminder_occurrence id (unikalny dedupe_key powiadomienia).
 * Pomija przypomnienia anulowane/zmienione/usunięte. Przypomnienia ustawione świadomie przez użytkownika
 * NIE są tłumione przez quiet hours (patrz docs/DECISIONS.md ADR-009); kategoria wyłączona => tylko w aplikacji.
 */
export async function handleReminderDispatch(deps: WorkerDeps, job: Job, now: Date): Promise<string> {
  const reminderId = String(job.payload.reminder_id ?? "");
  const occurrenceId = String(job.payload.occurrence_id ?? "");
  if (!job.user_id || !reminderId || !occurrenceId) throw new NonRetryableError("invalid_payload");

  return withTx(deps.pool, async (c) => {
    const r = (await c.query<{ id: string; user_id: string; workspace_id: string; title: string; status: string; remind_at: Date; timezone: string; recurrence_rule: string | null; sensitive: boolean; task_id: string | null }>(
      `select id, user_id, workspace_id, title, status, remind_at, timezone, recurrence_rule, sensitive, task_id from public.reminders where id = $1 for update`, [reminderId],
    )).rows[0];
    const occ = (await c.query<{ id: string; status: string; scheduled_for: Date }>(`select id, status, scheduled_for from public.reminder_occurrences where id = $1 for update`, [occurrenceId])).rows[0];
    if (!r || !occ) return "skipped:deleted";
    if (r.user_id !== job.user_id) throw new NonRetryableError("owner_mismatch"); // ponowna walidacja właściciela
    if (r.status !== "active" || occ.status !== "scheduled" || occ.scheduled_for.getTime() !== r.remind_at.getTime()) return `skipped:${r.status}/${occ.status}`;

    const prefs = (await c.query<{ lock_screen_previews: boolean; enabled: boolean | null }>(
      `select p.lock_screen_previews, np.enabled from public.user_preferences p
         left join public.notification_preferences np on np.user_id = p.user_id and np.category = 'reminder'
        where p.user_id = $1`, [r.user_id],
    )).rows[0];
    const hidePreview = r.sensitive && !prefs?.lock_screen_previews;
    const notif = (await c.query<{ id: string }>(
      `insert into public.notifications (user_id, workspace_id, category, title, body, data, sensitive, dedupe_key)
       values ($1,$2,'reminder',$3,$4,$5,$6,$7) on conflict (user_id, dedupe_key) do nothing returning id`,
      [r.user_id, r.workspace_id, "Przypomnienie", r.title, JSON.stringify({ reminder_id: r.id, occurrence_id: occ.id, url: `vero://reminders/${r.id}` }), r.sensitive, `reminder:${occ.id}`],
    )).rows[0];
    let status: Delivery["status"] = "suppressed";
    if (!notif) return "skipped:duplicate";
    if (prefs?.enabled === false) {
      await c.query(`update public.notifications set status = 'suppressed' where id = $1`, [notif.id]);
    } else {
      const d = await deliver(deps, c, {
        userId: r.user_id, notificationId: notif.id, category: "reminder",
        title: hidePreview ? "VERO — przypomnienie" : "Przypomnienie",
        body: hidePreview ? "Otwórz aplikację, aby zobaczyć szczegóły." : r.title,
        data: { reminder_id: r.id, occurrence_id: occ.id, url: `vero://reminders/${r.id}` },
      });
      status = d.status;
      if (status === "no_device") await c.query(`update public.notifications set status = 'no_device' where id = $1`, [notif.id]);
    }
    await c.query(`update public.reminder_occurrences set status = $2, sent_at = now() where id = $1`, [occ.id, status]);
    if (r.recurrence_rule) {
      const next = nextOccurrence(r.remind_at, r.timezone, r.recurrence_rule, now);
      if (next) await c.query(`update public.reminders set remind_at = $2 where id = $1`, [r.id, next]);
    } else {
      // jednorazowe: pozostaje aktywne do potwierdzenia "wykonane" przez użytkownika (akcja w powiadomieniu)
    }
    await c.query(
      `insert into public.audit_events (user_id, workspace_id, actor, action, target_type, target_id, metadata) values ($1,$2,'worker','reminder.dispatched','reminder',$3,$4)`,
      [r.user_id, r.workspace_id, r.id, JSON.stringify({ status, occurrence_id: occ.id })],
    );
    return status;
  });
}

/**
 * Harmonogram automatyzacji MVP (plan dnia). Idempotentne: unikalny (workflow_id, scheduled_for, dry_run).
 * Uruchamia tylko termin z ostatnich 30 minut (bez nadrabiania starych przebiegów po awarii).
 */
export async function scheduleWorkflows(deps: WorkerDeps, now: Date): Promise<number> {
  const wfs = await deps.pool.query<{ id: string; user_id: string; workspace_id: string; timezone: string; max_runs: number | null; runs_count: number; valid_until: Date | null; definition: { trigger: { time: string; days: number[] } }; current_version: number }>(
    `select w.id, w.user_id, w.workspace_id, w.timezone, w.max_runs, w.runs_count, w.valid_until, w.current_version, v.definition
       from public.workflows w join public.workflow_versions v on v.workflow_id = w.id and v.version = w.current_version
       join public.agent_controls c on c.user_id = w.user_id
      where w.status = 'active' and not c.stopped`,
  );
  let ran = 0;
  for (const w of wfs.rows) {
    if (w.valid_until && w.valid_until < now) continue;
    if (w.max_runs !== null && w.runs_count >= w.max_runs) continue;
    const local = DateTime.fromJSDate(now, { zone: w.timezone });
    const [h, m] = w.definition.trigger.time.split(":").map(Number);
    const scheduled = local.set({ hour: h!, minute: m!, second: 0, millisecond: 0 });
    if (!w.definition.trigger.days.includes(scheduled.weekday)) continue;
    const ageMin = local.diff(scheduled, "minutes").minutes;
    if (ageMin < 0 || ageMin > 30) continue;
    const inserted = await deps.pool.query<{ id: string }>(
      `insert into public.workflow_runs (workflow_id, user_id, workspace_id, version, scheduled_for) values ($1,$2,$3,$4,$5)
       on conflict (workflow_id, scheduled_for, dry_run) do nothing returning id`,
      [w.id, w.user_id, w.workspace_id, w.current_version, scheduled.toJSDate()],
    );
    const runId = inserted.rows[0]?.id;
    if (!runId) continue;
    try {
      const out = await runDayPlanBriefing(deps, { userId: w.user_id, workspaceId: w.workspace_id, timezone: w.timezone, now, workflowRunId: runId, dryRun: false });
      await deps.pool.query(`update public.workflow_runs set status = 'succeeded', output = $2, finished_at = now() where id = $1`, [runId, JSON.stringify(out)]);
      await deps.pool.query(`update public.workflows set runs_count = runs_count + 1 where id = $1`, [w.id]);
      ran += 1;
    } catch (e) {
      await deps.pool.query(`update public.workflow_runs set status = 'failed', error = $2, finished_at = now() where id = $1`, [runId, (e as Error).message.slice(0, 300)]);
      await deps.pool.query(
        `insert into public.notifications (user_id, workspace_id, category, title, body, dedupe_key) values ($1,$2,'error','Automatyzacja nie powiodła się','Plan dnia nie został przygotowany. Szczegóły w Centrum działań.',$3) on conflict do nothing`,
        [w.user_id, w.workspace_id, `wf-error:${runId}`],
      );
    }
  }
  return ran;
}

/** Plan dnia z rzeczywistych danych. dryRun=true: bez zapisu powiadomień i bez push (brak efektów ubocznych). */
export async function runDayPlanBriefing(deps: WorkerDeps, a: { userId: string; workspaceId: string; timezone: string; now: Date; workflowRunId: string | null; dryRun: boolean }) {
  const day = DateTime.fromJSDate(a.now, { zone: a.timezone });
  const start = day.startOf("day").toJSDate();
  const end = day.endOf("day").toJSDate();
  const tasks = await deps.pool.query<{ title: string }>(`select title from public.tasks where user_id = $1 and workspace_id = $2 and deleted_at is null and status in ('todo','in_progress') and due_at between $3 and $4 order by priority, due_at limit 10`, [a.userId, a.workspaceId, start, end]);
  const rems = await deps.pool.query<{ n: number }>(`select count(*)::int as n from public.reminders where user_id = $1 and workspace_id = $2 and status = 'active' and remind_at between $3 and $4`, [a.userId, a.workspaceId, start, end]);
  const overdue = await deps.pool.query<{ n: number }>(`select count(*)::int as n from public.tasks where user_id = $1 and workspace_id = $2 and deleted_at is null and status in ('todo','in_progress') and due_at < $3`, [a.userId, a.workspaceId, start]);
  const top = tasks.rows.slice(0, 3).map((t) => t.title);
  const body = [
    tasks.rows.length ? `Zadania na dziś: ${tasks.rows.length}. Najważniejsze: ${top.join(", ")}.` : "Brak zadań z terminem na dziś.",
    rems.rows[0]!.n ? `Przypomnienia: ${rems.rows[0]!.n}.` : "",
    overdue.rows[0]!.n ? `Zaległe: ${overdue.rows[0]!.n}.` : "",
    "Pogoda i dojazdy: niedostępne (brak podłączonego źródła).",
  ].filter(Boolean).join(" ");
  const output = { date: day.toISODate(), tasks: tasks.rows.length, reminders: rems.rows[0]!.n, overdue: overdue.rows[0]!.n, body };
  if (a.dryRun) return { ...output, dry_run: true };

  await withTx(deps.pool, async (c) => {
    const prefs = (await c.query<{ qs: string | null; qe: string | null; enabled: boolean | null }>(
      `select to_char(p.quiet_hours_start,'HH24:MI') as qs, to_char(p.quiet_hours_end,'HH24:MI') as qe, np.enabled
         from public.user_preferences p left join public.notification_preferences np on np.user_id = p.user_id and np.category = 'briefing' where p.user_id = $1`, [a.userId],
    )).rows[0];
    const n = (await c.query<{ id: string }>(
      `insert into public.notifications (user_id, workspace_id, category, title, body, data, dedupe_key) values ($1,$2,'briefing','Plan dnia',$3,$4,$5)
       on conflict (user_id, dedupe_key) do nothing returning id`,
      [a.userId, a.workspaceId, body, JSON.stringify({ url: "vero://home", workflow_run_id: a.workflowRunId }), `briefing:${a.workflowRunId ?? day.toISODate()}`],
    )).rows[0];
    if (!n) return;
    if (prefs?.enabled === false || inQuietHours(a.now, a.timezone, prefs?.qs ?? null, prefs?.qe ?? null)) {
      await c.query(`update public.notifications set status = 'suppressed' where id = $1`, [n.id]);
      return;
    }
    const d = await deliver(deps, c, { userId: a.userId, notificationId: n.id, title: "Plan dnia", body, data: { url: "vero://home" }, category: "briefing" });
    if (d.status === "no_device") await c.query(`update public.notifications set status = 'no_device' where id = $1`, [n.id]);
  });
  return output;
}
