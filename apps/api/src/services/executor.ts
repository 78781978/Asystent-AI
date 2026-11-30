/**
 * Silnik wykonywania narzędzi (spec §6, §25, §41, §43):
 * walidacja schematu → idempotencja → STOP ALL → integracja → polityka (deterministyczna) → zgoda R2/R3
 * → wykonanie w transakcji (RLS) → zapis kroku, tool_execution, audytu, użycia.
 * Każdy krok sprawdza bieżący stan zgody i STOP ALL — nie tylko na starcie przebiegu.
 */
import type { ToolResult } from "@vero/contracts";
import { evaluatePolicy, approvalPayloadHash, requestHash, APPROVAL_TTL_MS } from "@vero/domain";
import type { Db, Tx } from "../db.js";
import type { RequestContext } from "../auth.js";
import { getTool } from "../tools/registry.js";
import type { ToolContext, ToolExecOutcome } from "../tools/types.js";
import { AppError, sanitizeError } from "../lib/errors.js";
import { audit } from "./audit.js";

export interface StepResult extends ToolResult {
  stepId: string;
  tool: string;
  risk: string;
  deduplicated?: boolean;
  preview?: Record<string, unknown>;
  payloadHash?: string;
}

export interface ExecuteArgs {
  ctx: RequestContext;
  runId: string;
  toolName: string;
  rawInput: unknown;
  idempotencyKey: string;
  noMemory: boolean;
  /** Ustawiane wyłącznie przez endpoint potwierdzenia zgody */
  approvedApprovalId?: string;
  /** Istniejący krok (wznowienie po zgodzie) */
  existingStepId?: string;
  now?: Date;
}

export async function createRun(
  db: Db,
  ctx: RequestContext,
  args: { source: "text" | "voice" | "workflow" | "notification" | "api"; inputText?: string | null; conversationId?: string | null; planner: "deterministic" | "llm" | "voice_agent" | "workflow" },
): Promise<string> {
  return db.tx(ctx.userId, async (t) => {
    const rows = await t.sys<{ id: string }>(
      `insert into public.agent_runs (workspace_id, user_id, conversation_id, source, input_text, status, planner, correlation_id, started_at)
       values ($1,$2,$3,$4,$5,'running',$6,$7, now()) returning id`,
      [ctx.workspaceId, ctx.userId, args.conversationId ?? null, args.source, args.inputText ?? null, args.planner, ctx.correlationId],
    );
    return rows[0]!.id;
  });
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const e = new Error("Tool timeout");
      e.name = "TimeoutError";
      reject(e);
    }, ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

const STEP_STATUS: Record<ToolExecOutcome["status"], string> = {
  succeeded: "succeeded",
  failed: "failed",
  accepted: "queued", // przekazane do wykonania (np. na urządzeniu) ≠ zakończone
  unsupported: "unsupported",
};

export async function executeStep(db: Db, args: ExecuteArgs): Promise<StepResult> {
  const { ctx, runId } = args;
  const now = args.now ?? new Date();
  const tool = getTool(args.toolName);

  return db.tx(ctx.userId, async (t) => {
    // Przebieg musi należeć do użytkownika (ochrona przed fałszywym run_id).
    const run = (await t.sys<{ id: string; status: string; workspace_id: string }>(
      `select id, status, workspace_id from public.agent_runs where id = $1 and user_id = $2 for update`, [runId, ctx.userId],
    ))[0];
    if (!run) throw new AppError("run_not_found", 404, "Przebieg nie istnieje lub nie należy do Ciebie.");
    if (run.workspace_id !== ctx.workspaceId) throw new AppError("run_workspace_mismatch", 403, "Przebieg należy do innej przestrzeni.");
    if (run.status === "cancelled") throw new AppError("run_cancelled", 409, "Przebieg został anulowany — nowe kroki nie są wykonywane.");

    const nextSeq = async () => Number((await t.sys<{ n: number }>(`select coalesce(max(seq),0)+1 as n from public.agent_steps where run_id = $1`, [runId]))[0]!.n);
    const recordStep = async (s: { tool: string; risk: string; input: unknown; status: string; message: string; errorCode?: string; output?: unknown; approvalId?: string }) => {
      if (args.existingStepId) {
        await t.sys(
          `update public.agent_steps set status = $2, user_message = $3, error_code = $4, output = $5, finished_at = case when $2 in ('succeeded','failed','cancelled','skipped','unsupported') then now() else null end, started_at = coalesce(started_at, now())
            where id = $1`,
          [args.existingStepId, s.status, s.message, s.errorCode ?? null, s.output ?? null],
        );
        return args.existingStepId;
      }
      const rows = await t.sys<{ id: string }>(
        `insert into public.agent_steps (run_id, user_id, workspace_id, seq, tool_name, tool_version, risk, input, output, status, approval_id, user_message, error_code, started_at, finished_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now(), case when $10 in ('succeeded','failed','cancelled','skipped','unsupported') then now() else null end)
         returning id`,
        [runId, ctx.userId, ctx.workspaceId, await nextSeq(), s.tool, tool?.version ?? 0, s.risk, JSON.stringify(s.input ?? {}), s.output === undefined ? null : JSON.stringify(s.output), s.status, s.approvalId ?? null, s.message, s.errorCode ?? null],
      );
      return rows[0]!.id;
    };
    const recordExecution = async (stepId: string, status: string, extra: { externalId?: string; errorCode?: string; ms?: number }) => {
      await t.sys(
        `insert into public.tool_executions (step_id, run_id, user_id, workspace_id, tool_name, tool_version, idempotency_key, status, external_id, duration_ms, error_code)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [stepId, runId, ctx.userId, ctx.workspaceId, args.toolName, tool?.version ?? 0, args.idempotencyKey, status, extra.externalId ?? null, extra.ms ?? null, extra.errorCode ?? null],
      );
    };

    // 1. Narzędzie musi istnieć w rejestrze
    if (!tool) {
      const stepId = await recordStep({ tool: args.toolName.slice(0, 80), risk: "R4", input: {}, status: "unsupported", message: "Nieznane narzędzie.", errorCode: "unknown_tool" });
      return { status: "unsupported", runId, stepId, tool: args.toolName, risk: "R4", errorCode: "unknown_tool", userMessage: "To działanie nie jest dostępne w VERO." };
    }

    // 2. Walidacja schematu — wywołania niewalidujące się są odrzucane
    const parsed = tool.input.safeParse(args.rawInput);
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
      const stepId = await recordStep({ tool: tool.name, risk: tool.risk, input: {}, status: "failed", message: "Nieprawidłowe parametry działania.", errorCode: "invalid_input", output: { issues } });
      await recordExecution(stepId, "failed", { errorCode: "invalid_input" });
      return { status: "failed", runId, stepId, tool: tool.name, risk: tool.risk, errorCode: "invalid_input", userMessage: `Nieprawidłowe parametry: ${issues.join("; ")}`, data: { issues } };
    }
    const input = parsed.data as Record<string, unknown>;
    const reqHash = requestHash(tool.name, input);

    // 3. Idempotencja (A08): ten sam klucz + ten sam payload => ten sam wynik, bez duplikatu
    const idem = (await t.sys<{ request_hash: string; status: string; result: StepResult | null }>(
      `select request_hash, status, result from public.action_idempotency where user_id = $1 and idempotency_key = $2 for update`,
      [ctx.userId, args.idempotencyKey],
    ))[0];
    if (idem && !args.approvedApprovalId) {
      if (idem.request_hash !== reqHash) {
        return { status: "failed", runId, stepId: "", tool: tool.name, risk: tool.risk, errorCode: "idempotency_conflict", userMessage: "Ten klucz idempotencji użyto dla innej operacji." };
      }
      if (idem.status === "completed" && idem.result) return { ...idem.result, deduplicated: true };
      if (idem.status === "in_progress") {
        return { status: "accepted", runId, stepId: "", tool: tool.name, risk: tool.risk, errorCode: "in_progress", userMessage: "To działanie jest już w trakcie — sprawdzam jego status zamiast ponawiać." };
      }
    }

    // 4. Stan bieżący: STOP ALL, autonomia, pamięć, integracja
    const state = (await t.sys<{ stopped: boolean; autonomy_level: number; memory_enabled: boolean; memory_disabled_categories: string[]; morning: string | null }>(
      `select coalesce(c.stopped,false) as stopped, p.autonomy_level, p.memory_enabled, p.memory_disabled_categories, to_char(p.default_morning_time,'HH24:MI') as morning
         from public.user_preferences p left join public.agent_controls c on c.user_id = p.user_id where p.user_id = $1`,
      [ctx.userId],
    ))[0];
    if (!state) throw new Error("preferences missing");
    let integration: ToolContext["integration"] = null;
    if (tool.requiresIntegration?.length) {
      const row = (await t.sys<{ id: string; provider: string; mode: "mock" | "sandbox" | "production" }>(
        `select id, provider, mode from public.integrations where workspace_id = $1 and user_id = $2 and provider = any($3) and status = 'connected' order by updated_at desc limit 1`,
        [ctx.workspaceId, ctx.userId, tool.requiresIntegration],
      ))[0];
      integration = row ?? null;
    }

    // 5. Zgoda: musi być zatwierdzona, nieprzeterminowana i związana z dokładnie tym payloadem
    const payloadHash = approvalPayloadHash({ tool: tool.name, version: tool.version, userId: ctx.userId, workspaceId: ctx.workspaceId, input });
    let hasValidApproval = false;
    if (args.approvedApprovalId) {
      const ap = (await t.sys<{ status: string; payload_hash: string; expires_at: Date; tool_name: string }>(
        `select status, payload_hash, expires_at, tool_name from public.approvals where id = $1 and user_id = $2 and workspace_id = $3 for update`,
        [args.approvedApprovalId, ctx.userId, ctx.workspaceId],
      ))[0];
      hasValidApproval = Boolean(ap && ap.status === "approved" && ap.payload_hash === payloadHash && ap.tool_name === tool.name && new Date(ap.expires_at) > now);
    }

    const decision = evaluatePolicy({
      risk: tool.risk,
      effect: tool.effect,
      autonomyLevel: state.autonomy_level,
      agentsStopped: state.stopped,
      workspaceRole: ctx.workspaceRole,
      requiresIntegration: tool.requiresIntegration?.join(" / ") ?? null,
      integrationConnected: Boolean(integration),
      hasValidApproval,
    });

    if (decision.decision === "deny") {
      const status = decision.reason === "integration_missing" ? "unsupported" : "failed";
      const fallback = decision.reason === "integration_missing" && tool.preview ? { draft: tool.preview(input) } : undefined;
      const message = decision.reason === "integration_missing"
        ? `${decision.message} Nic nie zostało wysłane. ${fallback ? "Przygotowałem szkic do skopiowania." : ""}`.trim()
        : decision.message;
      const stepId = await recordStep({ tool: tool.name, risk: tool.risk, input, status, message, errorCode: decision.reason, output: fallback });
      await recordExecution(stepId, status === "unsupported" ? "unsupported" : "denied", { errorCode: decision.reason });
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "system", action: "policy.deny", targetType: "tool", targetId: tool.name, runId, correlationId: ctx.correlationId, metadata: { reason: decision.reason } });
      return { status: status === "unsupported" ? "unsupported" : "denied", runId, stepId, tool: tool.name, risk: tool.risk, errorCode: decision.reason, userMessage: message, ...(fallback ? { data: fallback } : {}) };
    }

    if (decision.decision === "require_approval") {
      const preview = tool.preview ? tool.preview(input) : input;
      const stepId = await recordStep({ tool: tool.name, risk: tool.risk, input, status: "awaiting_approval", message: "Czeka na Twoje zatwierdzenie." });
      const ap = await t.sys<{ id: string }>(
        `insert into public.approvals (user_id, workspace_id, run_id, step_id, tool_name, tool_version, risk, payload_hash, preview, expires_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
        [ctx.userId, ctx.workspaceId, runId, stepId, tool.name, tool.version, tool.risk, payloadHash, JSON.stringify(preview), new Date(now.getTime() + APPROVAL_TTL_MS)],
      );
      const approvalId = ap[0]!.id;
      await t.sys(`update public.agent_steps set approval_id = $2 where id = $1`, [stepId, approvalId]);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "system", action: "approval.requested", targetType: "approval", targetId: approvalId, runId, correlationId: ctx.correlationId, metadata: { tool: tool.name, risk: tool.risk } });
      await t.sys(
        `insert into public.notifications (user_id, workspace_id, category, title, body, data, dedupe_key)
         values ($1,$2,'approval','Działanie czeka na zatwierdzenie',$3,$4,$5) on conflict do nothing`,
        [ctx.userId, ctx.workspaceId, `VERO przygotował: ${tool.name}. Otwórz, aby sprawdzić szczegóły.`, JSON.stringify({ approval_id: approvalId, run_id: runId }), `approval:${approvalId}`],
      );
      return { status: "awaiting_approval", runId, stepId, approvalId, tool: tool.name, risk: tool.risk, preview, payloadHash, userMessage: "Przygotowałem działanie — czeka na Twoje zatwierdzenie (pokaż szczegóły w Centrum działań)." };
    }

    // 6. Wykonanie
    await t.sys(
      `insert into public.action_idempotency (user_id, idempotency_key, tool_name, request_hash, status) values ($1,$2,$3,$4,'in_progress')
       on conflict (user_id, idempotency_key) do update set status = 'in_progress', updated_at = now()`,
      [ctx.userId, args.idempotencyKey, tool.name, reqHash],
    );
    const stepId = await recordStep({ tool: tool.name, risk: tool.risk, input, status: "running", message: "Wykonuję…" });
    await t.sys(`select set_config('statement_timeout', $1, true)`, [String(tool.timeoutMs)]);
    const toolCtx: ToolContext = {
      ...ctx, runId, stepId, idempotencyKey: args.idempotencyKey, noMemory: args.noMemory, now,
      prefs: { memoryEnabled: state.memory_enabled, memoryDisabledCategories: state.memory_disabled_categories ?? [], morningTime: state.morning },
      integration,
    };
    const started = Date.now();
    let outcome: ToolExecOutcome;
    try {
      outcome = await t.savepoint("tool_exec", () => withTimeout(tool.execute(input, toolCtx, t), tool.timeoutMs));
    } catch (e) {
      const err = sanitizeError(e);
      outcome = { status: "failed", errorCode: err.code, userMessage: `Nie udało się wykonać działania (${err.message})` };
    }
    await t.sys(`select set_config('statement_timeout', '0', true)`);
    const ms = Date.now() - started;
    const stepStatus = STEP_STATUS[outcome.status];
    await t.sys(
      `update public.agent_steps set status = $2, user_message = $3, error_code = $4, output = $5, finished_at = case when $2 = 'queued' then null else now() end where id = $1`,
      [stepId, stepStatus, outcome.userMessage, outcome.errorCode ?? null, outcome.data === undefined ? null : JSON.stringify(outcome.data)],
    );
    await recordExecution(stepId, outcome.status, { externalId: outcome.externalId, errorCode: outcome.errorCode, ms });
    if (args.approvedApprovalId) {
      await t.sys(`update public.approvals set status = 'consumed', consumed_at = now() where id = $1`, [args.approvedApprovalId]);
    }
    const result: StepResult = {
      status: outcome.status, runId, stepId, tool: tool.name, risk: tool.risk, userMessage: outcome.userMessage,
      ...(outcome.data !== undefined ? { data: outcome.data } : {}),
      ...(outcome.externalId ? { externalId: outcome.externalId } : {}),
      ...(outcome.errorCode ? { errorCode: outcome.errorCode } : {}),
    };
    await t.sys(
      `update public.action_idempotency set status = $3, result = $4 where user_id = $1 and idempotency_key = $2`,
      [ctx.userId, args.idempotencyKey, outcome.status === "failed" ? "failed" : "completed", JSON.stringify(result)],
    );
    await t.sys(
      `insert into public.usage_events (user_id, workspace_id, kind, provider, quantity, cost_micros, run_id) values ($1,$2,'tool_call','vero',1,0,$3)`,
      [ctx.userId, ctx.workspaceId, runId],
    );
    await audit(t, {
      userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "assistant", action: `tool.${tool.name}.${outcome.status}`,
      targetType: "tool", targetId: outcome.externalId ?? null, runId, correlationId: ctx.correlationId, metadata: { risk: tool.risk, ms },
    });
    return result;
  });
}

/** Wylicza status przebiegu z faktycznych statusów kroków. */
export async function finalizeRun(t: Tx, runId: string, userId: string, summary?: string): Promise<string> {
  const steps = await t.sys<{ status: string }>(`select status from public.agent_steps where run_id = $1 and user_id = $2`, [runId, userId]);
  const run = (await t.sys<{ status: string }>(`select status from public.agent_runs where id = $1 and user_id = $2`, [runId, userId]))[0];
  if (run?.status === "cancelled") return "cancelled";
  const s = steps.map((x) => x.status);
  let status: string;
  if (!s.length) status = "succeeded";
  else if (s.some((x) => x === "awaiting_approval")) status = "awaiting_approval";
  else if (s.some((x) => x === "running" || x === "pending")) status = "running";
  else if (s.every((x) => x === "succeeded" || x === "queued")) status = "succeeded";
  else if (s.some((x) => x === "succeeded" || x === "queued")) status = "partially_succeeded";
  else if (s.every((x) => x === "cancelled")) status = "cancelled";
  else status = "failed";
  const terminal = ["succeeded", "partially_succeeded", "failed", "cancelled"].includes(status);
  await t.sys(
    `update public.agent_runs set status = $3, summary = coalesce($4, summary), finished_at = case when $5 then now() else null end where id = $1 and user_id = $2`,
    [runId, userId, status, summary ?? null, terminal],
  );
  return status;
}
