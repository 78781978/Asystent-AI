import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createHmac } from "node:crypto";
import { SignJWT } from "jose";
import { makeApp, login, cmd, NOW } from "./helpers.js";
import type { AppDeps } from "../src/app.js";
import type { VoiceProvider } from "../src/services/voice.js";
import { verifyElevenLabsSignature } from "../src/services/voice.js";

const WEBHOOK_SECRET = "whsec_test_123456";
const fakeVoice: VoiceProvider = {
  name: "fake",
  configured: true,
  async createConversationToken() { return { token: "fake-conversation-token", agentId: "agent_test", serverLocation: "us" }; },
  verifyWebhook: (raw, sig, now) => verifyElevenLabsSignature(WEBHOOK_SECRET, raw, sig, now),
};

let app: FastifyInstance;
let deps: AppDeps;
beforeAll(async () => { ({ app, deps } = await makeApp({}, fakeVoice)); });
afterAll(async () => { await app.close(); });

describe("A10: izolacja między użytkownikami i przestrzeniami (API + RLS)", () => {
  it("użytkownik B nie widzi ani nie modyfikuje danych A", async () => {
    const a = await login(app, "a");
    const b = await login(app, "b");
    const task = (await app.inject({ method: "POST", url: "/v1/tasks", headers: a.h, payload: { title: "Tajne zadanie A" } })).json().task;
    const note = (await app.inject({ method: "POST", url: "/v1/notes", headers: a.h, payload: { body: "Tajna notatka A" } })).json().note;
    expect((await app.inject({ method: "GET", url: `/v1/tasks/${task.id}`, headers: b.h })).statusCode).toBe(404);
    expect((await app.inject({ method: "PATCH", url: `/v1/tasks/${task.id}`, headers: b.h, payload: { title: "hack" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/v1/notes/${note.id}`, headers: b.h })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/v1/tasks", headers: b.h })).json().tasks).toHaveLength(0);
    // nagłówek workspace A użyty przez B
    const meA = (await app.inject({ method: "GET", url: "/v1/me", headers: a.h })).json();
    const wsA = meA.workspaces[0].id;
    const forged = await app.inject({ method: "GET", url: "/v1/tasks", headers: { ...b.h, "x-workspace-id": wsA } });
    expect(forged.statusCode).toBe(403);
    // narzędzie z cudzym id
    const inv = await app.inject({ method: "POST", url: "/v1/tools/update_task/invoke", headers: b.h, payload: { input: { task_id: task.id, status: "done" }, idempotency_key: "cross-tenant-01" } });
    expect(inv.json()).toMatchObject({ status: "failed" });
    expect((await app.inject({ method: "GET", url: `/v1/tasks/${task.id}`, headers: a.h })).json().task.status).toBe("todo");
  });

  it("RLS na poziomie bazy: rola authenticated z claims B nie odczyta wierszy A; anon nie ma dostępu", async () => {
    const a = await login(app, "a");
    const b = await login(app, "b");
    await app.inject({ method: "POST", url: "/v1/tasks", headers: a.h, payload: { title: "RLS A" } });
    await cmd(app, a.h, "Zapamiętaj, że lubię herbatę");
    const seen = await deps.db.tx(b.userId, async (t) => ({
      tasks: await t.user(`select * from public.tasks`),
      memory: await t.user(`select * from public.memory_items`),
      runs: await t.user(`select * from public.agent_runs`),
      audit: await t.user(`select * from public.audit_events`),
    }));
    expect(seen.tasks.filter((r) => r.user_id === a.userId)).toHaveLength(0);
    expect(seen.memory).toHaveLength(0);
    expect(seen.runs).toHaveLength(0);
    expect(seen.audit).toHaveLength(0);
    // próba wstawienia wiersza w cudzym workspace
    const wsA = (await deps.db.tx(null, (t) => t.sys<{ id: string }>(`select id from public.workspaces where owner_id = $1`, [a.userId])))[0]!.id;
    await expect(deps.db.tx(b.userId, (t) => t.user(`insert into public.tasks (workspace_id, user_id, title) values ($1,$2,'x')`, [wsA, b.userId]))).rejects.toThrow();
    // klient nie może pisać do tabel systemowych
    await expect(deps.db.tx(b.userId, (t) => t.user(`insert into public.agent_runs (workspace_id, user_id, source, correlation_id) values ($1,$2,'text','x')`, [wsA, b.userId]))).rejects.toThrow();
    await expect(deps.db.tx(b.userId, (t) => t.user(`update public.agent_controls set stopped = false`))).rejects.toThrow();
    // anon
    const anon = await deps.db.tx(null, async (t) => {
      await t.sys(`set local role anon`);
      return t.sys(`select count(*) from public.tasks`).then(() => "allowed", () => "denied");
    }).catch(() => "denied");
    expect(anon).toBe("denied");
  });

  it("fałszywy run_id innego użytkownika jest odrzucany", async () => {
    const a = await login(app, "a");
    const b = await login(app, "b");
    const r = await cmd(app, a.h, "Dodaj zadanie test run");
    const res = await app.inject({ method: "POST", url: "/v1/tools/create_task/invoke", headers: b.h, payload: { input: { title: "wstrzyknięte" }, idempotency_key: "fake-run-0001", run_id: r.body.run_id } });
    expect(res.statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/v1/runs/${r.body.run_id}`, headers: b.h })).statusCode).toBe(404);
  });

  it("tokeny: brak, zły podpis, zła audiencja => 401", async () => {
    expect((await app.inject({ method: "GET", url: "/v1/tasks" })).statusCode).toBe(401);
    const forged = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject("11111111-1111-1111-1111-111111111111").setAudience("authenticated").setExpirationTime("1h").sign(new TextEncoder().encode("wrong-secret-wrong-secret-wrong"));
    expect((await app.inject({ method: "GET", url: "/v1/tasks", headers: { authorization: `Bearer ${forged}` } })).statusCode).toBe(401);
    const badAud = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject("11111111-1111-1111-1111-111111111111").setAudience("anon").setExpirationTime("1h").sign(new TextEncoder().encode("test-secret-test-secret-test-secret-123"));
    expect((await app.inject({ method: "GET", url: "/v1/tasks", headers: { authorization: `Bearer ${badAud}` } })).statusCode).toBe(401);
  });
});

describe("CRUD, offline i wersjonowanie", () => {
  it("client_id deduplikuje zapisy z outboxu offline", async () => {
    const u = await login(app);
    const clientId = "7d1c5a0e-3b8f-4c2a-9b1e-2f4a6c8d0e11";
    const a = await app.inject({ method: "POST", url: "/v1/notes", headers: u.h, payload: { body: "Offline", client_id: clientId } });
    const b = await app.inject({ method: "POST", url: "/v1/notes", headers: u.h, payload: { body: "Offline", client_id: clientId } });
    expect(a.json().note.id).toBe(b.json().note.id);
  });

  it("notatki: wersjonowanie, konflikt zachowuje obie wersje, eksport Markdown", async () => {
    const u = await login(app);
    const n = (await app.inject({ method: "POST", url: "/v1/notes", headers: u.h, payload: { title: "Plan", body: "v1" } })).json().note;
    await app.inject({ method: "PATCH", url: `/v1/notes/${n.id}`, headers: u.h, payload: { body: "v2", expected_version: 1 } });
    const versions = (await app.inject({ method: "GET", url: `/v1/notes/${n.id}/versions`, headers: u.h })).json().versions;
    expect(versions[0]).toMatchObject({ version: 1, body: "v1" });
    const conflict = await app.inject({ method: "PATCH", url: `/v1/notes/${n.id}`, headers: u.h, payload: { body: "offline edit", expected_version: 1 } });
    expect(conflict.statusCode).toBe(409);
    const copyId = conflict.json().conflict_note_id;
    expect((await app.inject({ method: "GET", url: `/v1/notes/${copyId}`, headers: u.h })).json().note.body).toBe("offline edit");
    const md = await app.inject({ method: "GET", url: `/v1/notes/${n.id}/export?format=md`, headers: u.h });
    expect(md.body).toContain("# Plan\n\nv2");
  });

  it("przypomnienia: przełożenie i usunięcie aktualizują kolejkę (bez duplikatów)", async () => {
    const u = await login(app);
    const r = (await app.inject({ method: "POST", url: "/v1/reminders", headers: u.h, payload: { title: "Faktura", remind_at: "2026-12-01T10:00:00+01:00", timezone: "Europe/Warsaw" } })).json().reminder;
    await app.inject({ method: "PATCH", url: `/v1/reminders/${r.id}`, headers: u.h, payload: { snooze_tomorrow: true } });
    const jobs = await deps.db.tx(null, (t) => t.sys<{ status: string; run_at: Date }>(`select status, run_at from public.job_queue where payload->>'reminder_id' = $1 order by created_at`, [r.id]));
    expect(jobs.map((j) => j.status)).toEqual(["cancelled", "queued"]);
    expect(jobs[1]!.run_at.toISOString()).toBe("2026-12-02T09:00:00.000Z");
    await app.inject({ method: "DELETE", url: `/v1/reminders/${r.id}`, headers: u.h });
    const left = await deps.db.tx(null, (t) => t.sys(`select 1 from public.job_queue where payload->>'reminder_id' = $1 and status = 'queued'`, [r.id]));
    expect(left).toHaveLength(0);
    const past = await app.inject({ method: "POST", url: "/v1/reminders", headers: u.h, payload: { title: "x", remind_at: "2020-01-01T10:00:00+01:00", timezone: "Europe/Warsaw" } });
    expect(past.statusCode).toBe(400);
  });

  it("onboarding 18+ zapisuje zgody; bez potwierdzenia wieku odrzucony", async () => {
    const u = await login(app);
    expect((await app.inject({ method: "POST", url: "/v1/onboarding", headers: u.h, payload: { confirm_age_18_plus: false, accept_terms: true, accept_privacy_policy: true, acknowledge_ai: true, memory_opt_in: true } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/v1/onboarding", headers: u.h, payload: { confirm_age_18_plus: true, accept_terms: true, accept_privacy_policy: true, acknowledge_ai: true, memory_opt_in: false } })).statusCode).toBe(200);
    const consents = (await app.inject({ method: "GET", url: "/v1/consents", headers: u.h })).json().consents;
    expect(consents.map((c: { consent_type: string }) => c.consent_type).sort()).toEqual(["age_18_plus", "ai_disclosure", "memory", "privacy_policy", "terms"]);
    const me = (await app.inject({ method: "GET", url: "/v1/me", headers: u.h })).json();
    expect(me.preferences.memory_enabled).toBe(false);
    const r = await cmd(app, u.h, "Zapamiętaj, że lubię jazz");
    expect(r.body.steps[0].error_code).toBe("memory_disabled");
  });
});

describe("Głos i webhooki", () => {
  it("sesja głosowa: token od providera, zmienne dynamiczne z ograniczoną pamięcią", async () => {
    const u = await login(app);
    await cmd(app, u.h, "Zapamiętaj, że mam na imię Ola");
    const s = await app.inject({ method: "POST", url: "/v1/voice/sessions", headers: u.h, payload: {} });
    expect(s.statusCode).toBe(200);
    const body = s.json();
    expect(body.conversation_token).toBe("fake-conversation-token");
    expect(body.dynamic_variables.memory_context).toContain("Ola");
    expect(body.dynamic_variables.timezone).toBe("Europe/Warsaw");
    const noMem = (await app.inject({ method: "POST", url: "/v1/voice/sessions", headers: u.h, payload: { no_memory: true } })).json();
    expect(noMem.dynamic_variables.memory_context).toBe("");
    // client tool przez sesję głosową
    const inv = await app.inject({ method: "POST", url: "/v1/tools/create_note/invoke", headers: u.h, payload: { input: { body: "Z głosu" }, idempotency_key: "voice-tool-0001", voice_session_id: body.voice_session_id } });
    expect(inv.json().status).toBe("succeeded");
    const end = await app.inject({ method: "POST", url: `/v1/voice/sessions/${body.voice_session_id}/end`, headers: u.h, payload: { provider_conversation_id: "conv_test_1", duration_seconds: 42 } });
    expect(end.statusCode).toBe(200);
  });

  it("brak konfiguracji głosu => 503 z jasnym komunikatem (bez udawania)", async () => {
    const { app: plain } = await makeApp();
    const u = await login(plain);
    const s = await plain.inject({ method: "POST", url: "/v1/voice/sessions", headers: u.h, payload: {} });
    expect(s.statusCode).toBe(503);
    expect(s.json().error.code).toBe("voice_not_configured");
    expect((await plain.inject({ method: "GET", url: "/v1/capabilities" })).json().voice.status).toBe("not_configured");
    await plain.close();
  });

  it("webhook ElevenLabs: zły podpis 401, replay odrzucony, duplikat zdeduplikowany", async () => {
    const payload = JSON.stringify({ type: "post_call_transcription", data: { conversation_id: "conv_test_1", metadata: { call_duration_secs: 40 } } });
    const t = Math.floor(NOW.getTime() / 1000);
    const sign = (ts: number) => `t=${ts},v0=${createHmac("sha256", WEBHOOK_SECRET).update(`${ts}.${payload}`).digest("hex")}`;
    const post = (sig: string) => app.inject({ method: "POST", url: "/v1/webhooks/elevenlabs", headers: { "content-type": "application/json", "elevenlabs-signature": sig }, payload });
    expect((await post("t=1,v0=abcd")).statusCode).toBe(401);
    expect((await post(sign(t - 3600))).statusCode).toBe(401);
    const ok = await post(sign(t));
    expect(ok.statusCode).toBe(200);
    expect((await post(sign(t))).json().status).toBe("duplicate");
  });
});

describe("Prawa użytkownika", () => {
  it("eksport i usunięcie konta (kaskada, automatyzacje zatrzymane)", async () => {
    const u = await login(app);
    await cmd(app, u.h, "Dodaj zadanie przed usunięciem. Przypomnij mi jutro o 10 o koncie");
    await app.inject({ method: "POST", url: "/v1/workflows/daily-briefing", headers: u.h, payload: { time: "08:00", activate: true } });
    const exp = (await app.inject({ method: "GET", url: "/v1/account/export", headers: u.h })).json();
    expect(exp.tasks).toHaveLength(1);
    expect(exp.reminders).toHaveLength(1);
    expect((await app.inject({ method: "DELETE", url: "/v1/account", headers: u.h, payload: { confirm: "tak" } })).statusCode).toBe(400);
    const del = await app.inject({ method: "DELETE", url: "/v1/account", headers: u.h, payload: { confirm: "USUŃ KONTO" } });
    expect(del.statusCode).toBe(200);
    const left = await deps.db.tx(null, async (t) => ({
      tasks: await t.sys(`select 1 from public.tasks where user_id = $1`, [u.userId]),
      jobs: await t.sys(`select 1 from public.job_queue where user_id = $1`, [u.userId]),
      ws: await t.sys(`select 1 from public.workspaces where owner_id = $1`, [u.userId]),
    }));
    expect(left.tasks).toHaveLength(0);
    expect(left.jobs).toHaveLength(0);
    expect(left.ws).toHaveLength(0);
    expect((await app.inject({ method: "GET", url: "/v1/me", headers: u.h })).statusCode).toBe(403);
  });

  it("automatyzacja: podgląd przed włączeniem, nie można aktywować podczas STOP ALL", async () => {
    const u = await login(app);
    const w = (await app.inject({ method: "POST", url: "/v1/workflows/daily-briefing", headers: u.h, payload: { time: "07:45", days: [1, 2, 3] } })).json();
    expect(w.status).toBe("draft");
    expect(w.preview).toContain("07:45");
    await app.inject({ method: "POST", url: "/v1/control/stop-all", headers: u.h });
    const act = await app.inject({ method: "POST", url: `/v1/workflows/${w.workflow_id}/status`, headers: u.h, payload: { status: "active" } });
    expect(act.statusCode).toBe(409);
  });
});
