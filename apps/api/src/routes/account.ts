import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { AssistantProfilePatch, ConsentRequest, DeviceRegisterRequest, OnboardingRequest, PreferencesPatch, ProfilePatch, Uuid, VoiceSessionRequest } from "@vero/contracts";
import { buildMemoryContext } from "@vero/domain";
import type { AppDeps } from "../app.js";
import { AppError, notFound } from "../lib/errors.js";
import { audit } from "../services/audit.js";
import { KNOWN_PROVIDERS } from "../services/integrations.js";
import { searchMemory } from "../tools/registry.js";

const IdParam = z.object({ id: Uuid });

export function registerAccountRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, config } = deps;

  /** Co jest skonfigurowane — UI pokazuje uczciwe statusy (mock / not_configured). */
  app.get("/v1/capabilities", async () => ({
    voice: { provider: "elevenlabs", status: deps.voice.configured ? "configured_unverified" : "not_configured" },
    llm: { provider: "anthropic", status: deps.planner.configured ? "configured_unverified" : "not_configured", model: deps.planner.configured ? config.ANTHROPIC_MODEL : null },
    push: { provider: "expo", status: "worker_managed" },
    integrations_mock: config.INTEGRATIONS_MOCK === "true",
    dev_login: config.devLoginEnabled,
  }));

  // ------------------------------------------------------------------ Lokalny login deweloperski (nigdy w produkcji)
  if (config.devLoginEnabled) {
    app.post("/v1/dev/login", async (req) => {
      const { email } = z.object({ email: z.string().email() }).parse(req.body);
      const userId = await db.tx(null, async (t) => {
        const existing = await t.sys<{ id: string }>(`select id from auth.users where email = $1`, [email]);
        if (existing[0]) return existing[0].id;
        return (await t.sys<{ id: string }>(`insert into auth.users (email) values ($1) returning id`, [email]))[0]!.id;
      });
      return { access_token: await deps.auth.signDevToken(userId, email), user_id: userId, warning: "DEV LOGIN — tylko lokalnie" };
    });
  }

  // ------------------------------------------------------------------ Profil
  app.get("/v1/me", async (req) => {
    const ctx = await deps.ctx(req);
    return db.tx(ctx.userId, async (t) => {
      const profile = (await t.user(`select id, display_name, locale, timezone, currency, age_confirmed_at, onboarding_completed_at from public.profiles where id = $1`, [ctx.userId]))[0];
      const preferences = (await t.user(`select autonomy_level, memory_enabled, memory_disabled_categories, transcript_retention_days, store_raw_audio, to_char(quiet_hours_start,'HH24:MI') as quiet_hours_start, to_char(quiet_hours_end,'HH24:MI') as quiet_hours_end, to_char(default_morning_time,'HH24:MI') as default_morning_time, lock_screen_previews, stats_enabled, demo_mode from public.user_preferences where user_id = $1`, [ctx.userId]))[0];
      const assistant = (await t.user(`select name, voice_id, language, speech_rate, address_form, response_length, formality, persona from public.assistant_profiles where user_id = $1`, [ctx.userId]))[0];
      const workspaces = await t.user(`select w.id, w.name, w.kind, w.is_demo, m.role from public.workspaces w join public.workspace_members m on m.workspace_id = w.id and m.user_id = $1 order by w.kind = 'personal' desc, w.created_at`, [ctx.userId]);
      const controls = (await t.user(`select stopped, stopped_at from public.agent_controls where user_id = $1`, [ctx.userId]))[0];
      return { profile, preferences, assistant, workspaces, controls, current_workspace_id: ctx.workspaceId };
    });
  });

  app.patch("/v1/me/profile", async (req) => {
    const ctx = await deps.ctx(req);
    const p = ProfilePatch.parse(req.body);
    const profile = await db.tx(ctx.userId, (t) => t.user(`update public.profiles set display_name = case when $2 then $3 else display_name end, timezone = coalesce($4, timezone), locale = coalesce($5, locale) where id = $1 returning *`, [ctx.userId, p.display_name !== undefined, p.display_name ?? null, p.timezone ?? null, p.locale ?? null]));
    return { profile: profile[0] };
  });

  app.patch("/v1/me/preferences", async (req) => {
    const ctx = await deps.ctx(req);
    const p = PreferencesPatch.parse(req.body);
    return db.tx(ctx.userId, async (t) => {
      const row = (await t.user(
        `update public.user_preferences set
           autonomy_level = coalesce($2, autonomy_level), memory_enabled = coalesce($3, memory_enabled),
           memory_disabled_categories = coalesce($4, memory_disabled_categories), transcript_retention_days = coalesce($5, transcript_retention_days),
           quiet_hours_start = case when $6 then $7::time else quiet_hours_start end, quiet_hours_end = case when $8 then $9::time else quiet_hours_end end,
           default_morning_time = coalesce($10::time, default_morning_time), lock_screen_previews = coalesce($11, lock_screen_previews), stats_enabled = coalesce($12, stats_enabled)
         where user_id = $1 returning autonomy_level, memory_enabled`,
        [ctx.userId, p.autonomy_level ?? null, p.memory_enabled ?? null, p.memory_disabled_categories ?? null, p.transcript_retention_days ?? null,
          p.quiet_hours_start !== undefined, p.quiet_hours_start ?? null, p.quiet_hours_end !== undefined, p.quiet_hours_end ?? null, p.default_morning_time ?? null, p.lock_screen_previews ?? null, p.stats_enabled ?? null],
      ))[0];
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "preferences.update", correlationId: ctx.correlationId, metadata: { fields: Object.keys(p) } });
      return { preferences: row };
    });
  });

  app.patch("/v1/me/assistant", async (req) => {
    const ctx = await deps.ctx(req);
    const p = AssistantProfilePatch.parse(req.body);
    const sets: string[] = [];
    const params: unknown[] = [ctx.userId];
    for (const [k, v] of Object.entries(p)) {
      params.push(v);
      sets.push(`${k} = $${params.length}`); // klucze pochodzą ze ściśle zdefiniowanego schematu Zod
    }
    if (!sets.length) return { assistant: null };
    const row = await db.tx(ctx.userId, (t) => t.user(`update public.assistant_profiles set ${sets.join(", ")} where user_id = $1 returning *`, params));
    return { assistant: row[0] };
  });

  app.post("/v1/onboarding", async (req) => {
    const ctx = await deps.ctx(req);
    const b = OnboardingRequest.parse(req.body);
    return db.tx(ctx.userId, async (t) => {
      for (const type of ["age_18_plus", "terms", "privacy_policy", "ai_disclosure"] as const) {
        await t.user(`insert into public.consent_records (user_id, consent_type, granted) values ($1,$2,true)`, [ctx.userId, type]);
      }
      await t.user(`insert into public.consent_records (user_id, consent_type, granted) values ($1,'memory',$2)`, [ctx.userId, b.memory_opt_in]);
      await t.user(`update public.user_preferences set memory_enabled = $2 where user_id = $1`, [ctx.userId, b.memory_opt_in]);
      await t.user(
        `update public.profiles set age_confirmed_at = now(), onboarding_completed_at = now(), display_name = coalesce($2, display_name), timezone = coalesce($3, timezone) where id = $1`,
        [ctx.userId, b.display_name ?? null, b.timezone ?? null],
      );
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "onboarding.completed", correlationId: ctx.correlationId, metadata: { memory_opt_in: b.memory_opt_in } });
      return { completed: true };
    });
  });

  app.get("/v1/consents", async (req) => {
    const ctx = await deps.ctx(req);
    const consents = await db.tx(ctx.userId, (t) => t.user(`select distinct on (consent_type) consent_type, granted, document_version, granted_at from public.consent_records where user_id = $1 order by consent_type, granted_at desc`, [ctx.userId]));
    return { consents };
  });

  app.post("/v1/consents", async (req) => {
    const ctx = await deps.ctx(req);
    const b = ConsentRequest.parse(req.body);
    return db.tx(ctx.userId, async (t) => {
      await t.user(`insert into public.consent_records (user_id, consent_type, granted, document_version) values ($1,$2,$3,$4)`, [ctx.userId, b.consent_type, b.granted, b.document_version]);
      if (b.consent_type === "memory") await t.user(`update public.user_preferences set memory_enabled = $2 where user_id = $1`, [ctx.userId, b.granted]);
      if (b.consent_type === "sensitive_memory" && !b.granted) {
        // Cofnięcie zgody: dane wrażliwe są usuwane, nie tylko ukrywane.
        await t.user(`update public.memory_items set status = 'deleted' where user_id = $1 and sensitive and status <> 'deleted'`, [ctx.userId]);
      }
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: `consent.${b.granted ? "granted" : "revoked"}`, targetType: "consent", targetId: b.consent_type, correlationId: ctx.correlationId });
      return { ok: true };
    });
  });

  // ------------------------------------------------------------------ Urządzenia i powiadomienia
  app.post("/v1/devices", async (req) => {
    const ctx = await deps.ctx(req);
    const b = DeviceRegisterRequest.parse(req.body);
    return db.tx(ctx.userId, async (t) => {
      if (b.push_token) {
        // Rotacja/przeniesienie tokenu: token może należeć tylko do jednego aktywnego urządzenia.
        await t.sys(`update public.devices set revoked_at = now() where push_token = $1 and revoked_at is null and (user_id <> $2 or id <> coalesce($3::uuid, id))`, [b.push_token, ctx.userId, ctx.deviceId ?? null]);
      }
      let device;
      if (ctx.deviceId) {
        device = (await t.user(`update public.devices set platform = $2, push_token = $3, push_provider = $4, os_version = $5, app_version = $6, notifications_permission = $7, last_seen_at = now(), revoked_at = null where id = $1 returning id`,
          [ctx.deviceId, b.platform, b.push_token ?? null, b.push_provider ?? null, b.os_version ?? null, b.app_version ?? null, b.notifications_permission]))[0];
      }
      if (!device) {
        device = (await t.user(`insert into public.devices (user_id, platform, push_token, push_provider, os_version, app_version, notifications_permission) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
          [ctx.userId, b.platform, b.push_token ?? null, b.push_provider ?? null, b.os_version ?? null, b.app_version ?? null, b.notifications_permission]))[0];
      }
      return { device_id: (device as { id: string }).id };
    });
  });

  /** Wylogowanie z urządzenia: odsubskrybowanie push. */
  app.delete("/v1/devices/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const r = await db.tx(ctx.userId, (t) => t.user(`update public.devices set revoked_at = now(), push_token = null where id = $1 returning id`, [id]));
    if (!r[0]) throw notFound("Urządzenie");
    return { revoked: true };
  });

  app.get("/v1/notifications", async (req) => {
    const ctx = await deps.ctx(req);
    const notifications = await db.tx(ctx.userId, (t) => t.user(`select id, category, title, body, data, status, created_at, read_at from public.notifications where user_id = $1 order by created_at desc limit 100`, [ctx.userId]));
    return { notifications };
  });

  app.post("/v1/notifications/:id/read", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    await db.tx(ctx.userId, (t) => t.user(`update public.notifications set status = 'read', read_at = now() where id = $1`, [id]));
    return { ok: true };
  });

  // ------------------------------------------------------------------ Integracje (statusy, mock w dev)
  app.get("/v1/integrations", async (req) => {
    const ctx = await deps.ctx(req);
    const rows = await db.tx(ctx.userId, (t) => t.user<{ provider: string; status: string; mode: string; account_label: string | null; connected_at: Date | null; last_error: string | null }>(
      `select provider, status, mode, account_label, connected_at, last_error from public.integrations where workspace_id = $1`, [ctx.workspaceId]));
    return {
      integrations: KNOWN_PROVIDERS.map((p) => {
        const r = rows.find((x) => x.provider === p.provider);
        return { ...p, status: r?.status ?? "not_configured", mode: r?.mode ?? null, account_label: r?.account_label ?? null, connected_at: r?.connected_at ?? null, oauth_available: false };
      }),
    };
  });

  app.post("/v1/integrations/:provider/connect", async (req) => {
    const ctx = await deps.ctx(req);
    const { provider } = z.object({ provider: z.enum(KNOWN_PROVIDERS.map((p) => p.provider) as [string, ...string[]]) }).parse(req.params);
    if (config.INTEGRATIONS_MOCK !== "true") {
      throw new AppError("integration_not_available", 501, "Połączenie OAuth dla tej integracji nie jest jeszcze dostępne (roadmapa V1). Wymaga konfiguracji klienta OAuth po stronie serwera.");
    }
    return db.tx(ctx.userId, async (t) => {
      await t.sys(
        `insert into public.integrations (user_id, workspace_id, provider, status, mode, scopes, account_label, connected_at)
         values ($1,$2,$3,'connected','mock','{}','[MOCK] konto testowe', now())
         on conflict (workspace_id, provider) do update set status = 'connected', mode = 'mock', connected_at = now(), revoked_at = null`,
        [ctx.userId, ctx.workspaceId, provider],
      );
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "integration.connect", targetType: "integration", targetId: provider, correlationId: ctx.correlationId, metadata: { mode: "mock" } });
      return { provider, status: "connected", mode: "mock", warning: "Tryb MOCK — żadne dane nie opuszczają systemu." };
    });
  });

  /** A13: cofnięcie integracji blokuje przyszłe kroki (policy sprawdza status przy każdym kroku). */
  app.post("/v1/integrations/:provider/disconnect", async (req) => {
    const ctx = await deps.ctx(req);
    const { provider } = z.object({ provider: z.string().max(40) }).parse(req.params);
    return db.tx(ctx.userId, async (t) => {
      const r = await t.sys<{ id: string }>(`update public.integrations set status = 'revoked', revoked_at = now() where workspace_id = $1 and user_id = $2 and provider = $3 returning id`, [ctx.workspaceId, ctx.userId, provider]);
      if (!r[0]) throw notFound("Integracja");
      await t.sys(`delete from private.integration_credentials where integration_id = $1`, [r[0].id]);
      await t.sys(
        `update public.approvals set status = 'invalidated' where user_id = $1 and status = 'pending' and tool_name in ('send_email')`, [ctx.userId],
      );
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "integration.revoke", targetType: "integration", targetId: provider, correlationId: ctx.correlationId });
      return { provider, status: "revoked", note: "Lokalne tokeny usunięto. Odwołanie dostępu u dostawcy potwierdzamy tylko, gdy dostawca to zwróci (w trybie mock nie dotyczy)." };
    });
  });

  // ------------------------------------------------------------------ Audyt i użycie
  app.get("/v1/audit", async (req) => {
    const ctx = await deps.ctx(req);
    const events = await db.tx(ctx.userId, (t) => t.user(`select id, actor, action, target_type, target_id, run_id, metadata, created_at from public.audit_events where user_id = $1 order by created_at desc limit 200`, [ctx.userId]));
    return { events };
  });

  app.get("/v1/usage/summary", async (req) => {
    const ctx = await deps.ctx(req);
    const usage = await db.tx(ctx.userId, (t) => t.user(
      `select kind, provider, sum(quantity)::float as quantity, sum(cost_micros)::bigint as cost_micros, bool_and(cost_is_estimate) as estimated
         from public.usage_events where user_id = $1 and created_at > date_trunc('month', now()) group by kind, provider order by kind`, [ctx.userId]));
    return { period: "current_month", usage };
  });

  // ------------------------------------------------------------------ Automatyzacja MVP: codzienny plan dnia (harmonogram)
  app.get("/v1/workflows", async (req) => {
    const ctx = await deps.ctx(req);
    const workflows = await db.tx(ctx.userId, (t) => t.user(
      `select w.*, (select definition from public.workflow_versions v where v.workflow_id = w.id and v.version = w.current_version) as definition,
              (select json_agg(r order by r.started_at desc) from (select id, status, dry_run, started_at, finished_at, error from public.workflow_runs where workflow_id = w.id order by started_at desc limit 10) r) as recent_runs
         from public.workflows w where w.workspace_id = $1 and w.status <> 'archived' order by w.created_at`, [ctx.workspaceId]));
    return { workflows };
  });

  app.post("/v1/workflows/daily-briefing", async (req) => {
    const ctx = await deps.ctx(req);
    const b = z.object({ time: z.string().regex(/^\d{2}:\d{2}$/), days: z.array(z.number().int().min(1).max(7)).min(1).max(7).default([1, 2, 3, 4, 5]), activate: z.boolean().default(false) }).strict().parse(req.body);
    const definition = {
      trigger: { type: "schedule", time: b.time, days: b.days, timezone: ctx.timezone },
      conditions: [],
      actions: [{ type: "notify_day_plan", category: "briefing" }],
      allowed_tools: ["get_day_plan"],
      approval_gates: [],
      on_error: "notify",
      max_runs_per_day: 1,
    };
    return db.tx(ctx.userId, async (t) => {
      const existing = (await t.sys<{ id: string; current_version: number }>(`select id, current_version from public.workflows where user_id = $1 and workspace_id = $2 and name = 'Plan dnia'`, [ctx.userId, ctx.workspaceId]))[0];
      let id: string;
      let version: number;
      if (existing) {
        id = existing.id;
        version = existing.current_version + 1;
        await t.sys(`update public.workflows set current_version = $2, timezone = $3, status = case when $4 then 'active' else status end where id = $1`, [id, version, ctx.timezone, b.activate]);
      } else {
        version = 1;
        id = (await t.sys<{ id: string }>(`insert into public.workflows (workspace_id, user_id, name, status, timezone) values ($1,$2,'Plan dnia',$3,$4) returning id`, [ctx.workspaceId, ctx.userId, b.activate ? "active" : "draft", ctx.timezone]))[0]!.id;
      }
      await t.sys(`insert into public.workflow_versions (workflow_id, user_id, workspace_id, version, definition) values ($1,$2,$3,$4,$5)`, [id, ctx.userId, ctx.workspaceId, version, JSON.stringify(definition)]);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "workflow.save", targetType: "workflow", targetId: id, correlationId: ctx.correlationId, metadata: { version, activate: b.activate } });
      const dayNames = ["", "pon", "wt", "śr", "czw", "pt", "sob", "niedz"];
      return {
        workflow_id: id, version, status: b.activate ? "active" : "draft",
        preview: `W dni: ${b.days.map((d) => dayNames[d]).join(", ")} o ${b.time} (${ctx.timezone}) VERO wyśle powiadomienie z planem dnia (zadania, przypomnienia, wydarzenia). Bez działań zewnętrznych. Max 1 raz dziennie.`,
      };
    });
  });

  app.post("/v1/workflows/:id/status", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const { status } = z.object({ status: z.enum(["active", "paused", "archived"]) }).parse(req.body);
    return db.tx(ctx.userId, async (t) => {
      if (status === "active") {
        const stopped = (await t.sys<{ stopped: boolean }>(`select stopped from public.agent_controls where user_id = $1`, [ctx.userId]))[0]?.stopped;
        if (stopped) throw new AppError("agents_stopped", 409, "Agenci są zatrzymani (STOP ALL). Najpierw wznów agentów.");
      }
      const r = await t.sys(`update public.workflows set status = $3 where id = $1 and user_id = $2 returning id`, [id, ctx.userId, status]);
      if (!r[0]) throw notFound("Automatyzacja");
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: `workflow.${status}`, targetType: "workflow", targetId: id, correlationId: ctx.correlationId });
      return { workflow_id: id, status };
    });
  });

  // ------------------------------------------------------------------ Głos (ElevenLabs)
  app.post("/v1/voice/sessions", async (req, reply) => {
    const ctx = await deps.ctx(req);
    const b = VoiceSessionRequest.parse(req.body ?? {});
    if (!deps.voice.configured) {
      return reply.status(503).send({ error: { code: "voice_not_configured", message: "Głos ElevenLabs nie jest skonfigurowany na serwerze (brak ELEVENLABS_API_KEY / ELEVENLABS_AGENT_ID). Użyj czatu tekstowego.", correlation_id: req.id } });
    }
    const now = deps.now();
    const ctxData = await db.tx(ctx.userId, async (t) => {
      const p = (await t.sys<{ memory_enabled: boolean; stopped: boolean; name: string; display_name: string | null; language: string; persona: string; response_length: string; voice_id: string | null }>(
        `select p.memory_enabled, coalesce(c.stopped,false) as stopped, a.name, pr.display_name, a.language, a.persona, a.response_length, a.voice_id
           from public.user_preferences p join public.assistant_profiles a on a.user_id = p.user_id join public.profiles pr on pr.id = p.user_id
           left join public.agent_controls c on c.user_id = p.user_id where p.user_id = $1`, [ctx.userId]))[0]!;
      const memory = p.memory_enabled && !b.no_memory ? await searchMemory(t, { workspaceId: ctx.workspaceId, now }, "", 6, false) : [];
      const vs = (await t.sys<{ id: string }>(
        `insert into public.voice_sessions (user_id, workspace_id, device_id, conversation_id, status) values ($1,$2,$3,$4,'created') returning id`,
        [ctx.userId, ctx.workspaceId, b.device_id ?? ctx.deviceId ?? null, b.conversation_id ?? null]))[0]!;
      return { p, memory, voiceSessionId: vs.id };
    });
    let token;
    try {
      token = await deps.voice.createConversationToken({ userId: ctx.userId });
    } catch {
      await db.tx(ctx.userId, (t) => t.sys(`update public.voice_sessions set status = 'failed', ended_at = now() where id = $1`, [ctxData.voiceSessionId]));
      throw new AppError("voice_provider_error", 502, "Nie udało się rozpocząć sesji głosowej u dostawcy. Spróbuj ponownie lub użyj czatu.");
    }
    return {
      voice_session_id: ctxData.voiceSessionId,
      conversation_token: token.token,
      server_location: token.serverLocation,
      agents_stopped: ctxData.p.stopped,
      // Zmienne dynamiczne agenta — tylko niezbędny, ograniczony fragment pamięci (spec §5, §42).
      dynamic_variables: {
        assistant_name: ctxData.p.name,
        user_name: ctxData.p.display_name ?? "",
        timezone: ctx.timezone,
        now_iso: now.toISOString(),
        persona: ctxData.p.persona,
        response_length: ctxData.p.response_length,
        memory_context: buildMemoryContext(ctxData.memory),
        voice_session_id: ctxData.voiceSessionId,
      },
      overrides: { agent: { language: ctxData.p.language }, ...(ctxData.p.voice_id ? { tts: { voiceId: ctxData.p.voice_id } } : {}) },
    };
  });

  app.post("/v1/voice/sessions/:id/end", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const b = z.object({ provider_conversation_id: z.string().max(200).optional(), duration_seconds: z.number().int().min(0).max(4 * 3600).optional(), reason: z.string().max(60).optional() }).strict().parse(req.body ?? {});
    return db.tx(ctx.userId, async (t) => {
      const r = await t.sys(`update public.voice_sessions set status = 'ended', ended_at = now(), provider_conversation_id = coalesce($3, provider_conversation_id), duration_seconds = $4 where id = $1 and user_id = $2 and status <> 'ended' returning id`,
        [id, ctx.userId, b.provider_conversation_id ?? null, b.duration_seconds ?? null]);
      if (!r[0]) throw notFound("Sesja głosowa");
      if (b.duration_seconds) {
        // Szacunek po stronie klienta; rzeczywiste zużycie przychodzi webhookiem post-call.
        await t.sys(`insert into public.usage_events (user_id, workspace_id, kind, provider, quantity, cost_is_estimate) values ($1,$2,'voice_seconds','elevenlabs',$3,true)`, [ctx.userId, ctx.workspaceId, b.duration_seconds]);
      }
      return { ended: true };
    });
  });

  /** Webhook post-call ElevenLabs: podpis HMAC, ochrona replay, deduplikacja. Transkrypcji nie zapisujemy w logach. */
  app.post("/v1/webhooks/elevenlabs", async (req, reply) => {
    const sig = req.headers["elevenlabs-signature"];
    if (!deps.voice.verifyWebhook(req.rawBody ?? "", typeof sig === "string" ? sig : undefined, deps.now())) {
      return reply.status(401).send({ error: { code: "invalid_signature", message: "Invalid signature" } });
    }
    const body = z.object({ type: z.string(), event_timestamp: z.number().optional(), data: z.object({ conversation_id: z.string(), metadata: z.object({ call_duration_secs: z.number().optional() }).passthrough().optional() }).passthrough() }).passthrough().parse(req.body);
    const eventId = `${body.type}:${body.data.conversation_id}`;
    return db.tx(null, async (t) => {
      const ins = await t.sys(`insert into public.webhook_events (provider, provider_event_id) values ('elevenlabs',$1) on conflict do nothing returning id`, [eventId]);
      if (!ins[0]) return { status: "duplicate" };
      const vs = (await t.sys<{ id: string; user_id: string; workspace_id: string }>(`select id, user_id, workspace_id from public.voice_sessions where provider_conversation_id = $1`, [body.data.conversation_id]))[0];
      const secs = body.data.metadata?.call_duration_secs;
      if (vs && secs !== undefined) {
        await t.sys(`insert into public.usage_events (user_id, workspace_id, kind, provider, quantity, cost_is_estimate) values ($1,$2,'voice_seconds','elevenlabs',$3,false)`, [vs.user_id, vs.workspace_id, secs]);
      }
      await t.sys(`update public.webhook_events set status = 'processed', processed_at = now() where provider = 'elevenlabs' and provider_event_id = $1`, [eventId]);
      return { status: vs ? "processed" : "unmatched" };
    });
  });

  // ------------------------------------------------------------------ Prawa użytkownika: eksport i usunięcie konta
  app.get("/v1/account/export", async (req) => {
    const ctx = await deps.ctx(req);
    return db.tx(ctx.userId, async (t) => {
      const q = (sql: string) => t.user(sql, [ctx.userId]);
      return {
        exported_at: deps.now().toISOString(),
        format_version: 1,
        profile: (await q(`select * from public.profiles where id = $1`))[0],
        preferences: (await q(`select * from public.user_preferences where user_id = $1`))[0],
        assistant: (await q(`select * from public.assistant_profiles where user_id = $1`))[0],
        workspaces: await q(`select w.* from public.workspaces w join public.workspace_members m on m.workspace_id = w.id where m.user_id = $1`),
        tasks: await q(`select * from public.tasks where user_id = $1`),
        notes: await q(`select * from public.notes where user_id = $1`),
        reminders: await q(`select * from public.reminders where user_id = $1`),
        memory: await q(`select id, layer, category, content, status, source_type, created_at, updated_at from public.memory_items where user_id = $1 and status <> 'deleted'`),
        conversations: await q(`select * from public.conversations where user_id = $1`),
        messages: await q(`select * from public.messages where user_id = $1`),
        consents: await q(`select * from public.consent_records where user_id = $1`),
        runs: await q(`select id, source, status, summary, created_at from public.agent_runs where user_id = $1`),
        audit: await q(`select actor, action, target_type, created_at from public.audit_events where user_id = $1`),
      };
    });
  });

  app.delete("/v1/account", async (req) => {
    const ctx = await deps.ctx(req);
    z.object({ confirm: z.literal("USUŃ KONTO") }).parse(req.body);
    const ref = randomUUID();
    await db.tx(ctx.userId, async (t) => {
      // 1. Zatrzymaj automatyzacje i agentów, 2. odwołaj urządzenia i integracje, 3. usuń dane (kaskada od auth.users).
      await t.sys(`update public.agent_controls set stopped = true, stopped_at = now() where user_id = $1`, [ctx.userId]);
      await t.sys(`update public.workflows set status = 'archived' where user_id = $1`, [ctx.userId]);
      await t.sys(`update public.job_queue set status = 'cancelled' where user_id = $1 and status in ('queued','running')`, [ctx.userId]);
      await t.sys(`update public.devices set revoked_at = now(), push_token = null where user_id = $1`, [ctx.userId]);
      await t.sys(`delete from private.integration_credentials where integration_id in (select id from public.integrations where user_id = $1)`, [ctx.userId]);
      await audit(t, { userId: null, actor: "user", action: "account.deleted", correlationId: ctx.correlationId, metadata: { ref } });
      await t.sys(`delete from public.workspaces where owner_id = $1`, [ctx.userId]);
      await t.sys(`delete from auth.users where id = $1`, [ctx.userId]);
    });
    return {
      deleted: true, reference: ref,
      message: "Konto i aktywne dane zostały usunięte. Kopie zapasowe bazy wygasają zgodnie z polityką retencji (do 30 dni). Usunięcia u zewnętrznych dostawców potwierdzamy tylko, gdy dostawca to potwierdzi.",
    };
  });
}
