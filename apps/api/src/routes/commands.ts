import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApprovalDecision, CommandRequest, ToolInvokeRequest, ToolInputSchemas, Uuid } from "@vero/contracts";
import type { AppDeps } from "../app.js";
import { handleCommand } from "../services/orchestrator.js";
import { createRun, executeStep, finalizeRun } from "../services/executor.js";
import { TOOLS, getTool } from "../tools/registry.js";
import { AppError, notFound } from "../lib/errors.js";
import { audit } from "../services/audit.js";

const IdParam = z.object({ id: Uuid });

export function registerCommandRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;

  /** Polecenie tekstowe/głosowe → przebieg z prawdziwymi wynikami. */
  app.post("/v1/commands", async (req) => {
    const ctx = await deps.ctx(req);
    const body = CommandRequest.parse(req.body);
    return handleCommand({ db, planner: deps.planner, now: deps.now }, ctx, body);
  });

  /** Katalog narzędzi (JSON Schema) — źródło definicji client tools dla agenta ElevenLabs. */
  app.get("/v1/tools", async (req) => {
    await deps.ctx(req);
    return {
      tools: Object.values(TOOLS).map((t) => ({
        name: t.name, version: t.version, description: t.description, risk: t.risk, effect: t.effect, scopes: t.scopes,
        requires_integration: t.requiresIntegration ?? [], timeout_ms: t.timeoutMs,
        input_schema: z.toJSONSchema(ToolInputSchemas[t.name as keyof typeof ToolInputSchemas], { io: "input" }),
      })),
    };
  });

  /** Wywołanie pojedynczego narzędzia (client tools agenta głosowego). Ten sam executor, policy i RLS co czat. */
  app.post("/v1/tools/:name/invoke", async (req) => {
    const ctx = await deps.ctx(req);
    const { name } = z.object({ name: z.string().max(80) }).parse(req.params);
    const body = ToolInvokeRequest.parse(req.body);
    if (!getTool(name)) throw new AppError("unknown_tool", 404, "Nieznane narzędzie.");
    let runId = body.run_id;
    if (body.voice_session_id) {
      const vs = await db.tx(ctx.userId, (t) => t.sys(`select id from public.voice_sessions where id = $1 and user_id = $2 and workspace_id = $3`, [body.voice_session_id, ctx.userId, ctx.workspaceId]));
      if (!vs[0]) throw new AppError("voice_session_invalid", 403, "Sesja głosowa nie należy do Ciebie.");
    }
    if (!runId) runId = await createRun(db, ctx, { source: body.voice_session_id ? "voice" : "api", inputText: null, planner: "voice_agent" });
    const result = await executeStep(db, { ctx, runId, toolName: name, rawInput: body.input, idempotencyKey: body.idempotency_key, noMemory: false, now: deps.now() });
    await db.tx(ctx.userId, (t) => finalizeRun(t, runId!, ctx.userId));
    return result;
  });

  app.get("/v1/runs", async (req) => {
    const ctx = await deps.ctx(req);
    const q = z.object({ status: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(100).default(30), before: z.string().datetime({ offset: true }).optional() }).parse(req.query);
    const runs = await db.tx(ctx.userId, (t) =>
      t.user(
        `select r.id, r.source, r.status, r.planner, r.summary, r.input_text, r.created_at, r.finished_at,
                (select count(*) from public.agent_steps s where s.run_id = r.id)::int as steps_count
           from public.agent_runs r where r.workspace_id = $1 and ($2::text is null or r.status = $2) and ($3::timestamptz is null or r.created_at < $3)
          order by r.created_at desc limit $4`,
        [ctx.workspaceId, q.status ?? null, q.before ?? null, q.limit],
      ),
    );
    return { runs };
  });

  app.get("/v1/runs/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    return db.tx(ctx.userId, async (t) => {
      const run = (await t.user(`select * from public.agent_runs where id = $1`, [id]))[0];
      if (!run) throw notFound("Przebieg");
      const steps = await t.user(`select id, seq, tool_name, risk, status, user_message, output, approval_id, error_code, started_at, finished_at from public.agent_steps where run_id = $1 order by seq`, [id]);
      return { run, steps };
    });
  });

  app.post("/v1/runs/:id/cancel", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    return db.tx(ctx.userId, async (t) => {
      const run = (await t.sys<{ status: string }>(`select status from public.agent_runs where id = $1 and user_id = $2 for update`, [id, ctx.userId]))[0];
      if (!run) throw notFound("Przebieg");
      const cancelled = await t.sys(`update public.agent_steps set status = 'cancelled', finished_at = now() where run_id = $1 and status in ('pending','awaiting_approval','queued') returning id`, [id]);
      await t.sys(`update public.approvals set status = 'invalidated', decided_at = now() where run_id = $1 and status = 'pending'`, [id]);
      const done = await t.sys<{ n: number }>(`select count(*)::int as n from public.agent_steps where run_id = $1 and status = 'succeeded'`, [id]);
      await t.sys(`update public.agent_runs set status = 'cancelled', finished_at = now() where id = $1 and status not in ('succeeded','failed','partially_succeeded','cancelled')`, [id]);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "run.cancel", targetType: "run", targetId: id, runId: id, correlationId: ctx.correlationId });
      return {
        run_id: id, cancelled_steps: cancelled.length, already_executed_steps: done[0]!.n,
        message: done[0]!.n ? `Anulowano ${cancelled.length} oczekujących kroków. ${done[0]!.n} wykonanych już kroków nie zostało cofniętych automatycznie.` : `Anulowano ${cancelled.length} oczekujących kroków.`,
      };
    });
  });

  app.get("/v1/approvals", async (req) => {
    const ctx = await deps.ctx(req);
    const q = z.object({ status: z.enum(["pending", "approved", "rejected", "expired", "consumed", "invalidated"]).default("pending") }).parse(req.query);
    const approvals = await db.tx(ctx.userId, async (t) => {
      await t.sys(`update public.approvals set status = 'expired' where user_id = $1 and status = 'pending' and expires_at < $2`, [ctx.userId, deps.now()]);
      return t.user(`select id, run_id, step_id, tool_name, risk, payload_hash, preview, status, expires_at, created_at from public.approvals where workspace_id = $1 and status = $2 order by created_at desc limit 50`, [ctx.workspaceId, q.status]);
    });
    return { approvals };
  });

  /** Potwierdzenie zgody: wymaga hash payloadu widzianego przez użytkownika; wykonanie przechodzi ponownie przez policy. */
  app.post("/v1/approvals/:id/confirm", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const body = ApprovalDecision.parse(req.body);
    const now = deps.now();
    // Unieważnienie (wygaśnięcie / zły hash) musi zostać ZATWIERDZONE — dlatego błąd zwracamy po commit, nie rzucamy w transakcji.
    const decision = await db.tx(ctx.userId, async (t) => {
      const row = (await t.sys<{ id: string; status: string; payload_hash: string; expires_at: Date; run_id: string; step_id: string; workspace_id: string }>(
        `select id, status, payload_hash, expires_at, run_id, step_id, workspace_id from public.approvals where id = $1 and user_id = $2 for update`, [id, ctx.userId],
      ))[0];
      if (!row) throw notFound("Zgoda");
      if (row.workspace_id !== ctx.workspaceId) throw new AppError("workspace_mismatch", 403, "Zgoda dotyczy innej przestrzeni.");
      if (row.status !== "pending") throw new AppError("approval_not_pending", 409, `Ta zgoda ma status: ${row.status}.`);
      if (new Date(row.expires_at) <= now) {
        await t.sys(`update public.approvals set status = 'expired' where id = $1`, [id]);
        await t.sys(`update public.agent_steps set status = 'cancelled', user_message = 'Zgoda wygasła.', finished_at = now() where id = $1`, [row.step_id]);
        await finalizeRun(t, row.run_id, ctx.userId);
        return { error: new AppError("approval_expired", 409, "Zgoda wygasła — przygotuj działanie ponownie.") };
      }
      if (body.payload_hash !== row.payload_hash) {
        await t.sys(`update public.approvals set status = 'invalidated', decided_at = now() where id = $1`, [id]);
        await t.sys(`update public.agent_steps set status = 'cancelled', user_message = 'Zgoda unieważniona (zmieniona treść).', finished_at = now() where id = $1`, [row.step_id]);
        await finalizeRun(t, row.run_id, ctx.userId);
        await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "system", action: "approval.invalidated", targetType: "approval", targetId: id, runId: row.run_id, correlationId: ctx.correlationId, metadata: { reason: "hash_mismatch" } });
        return { error: new AppError("approval_hash_mismatch", 409, "Treść działania zmieniła się — zgoda została unieważniona.") };
      }
      await t.sys(`update public.approvals set status = 'approved', decided_at = now() where id = $1`, [id]);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "approval.approved", targetType: "approval", targetId: id, runId: row.run_id, correlationId: ctx.correlationId });
      const step = (await t.sys<{ id: string; tool_name: string; input: unknown }>(`select id, tool_name, input from public.agent_steps where id = $1`, [row.step_id]))[0]!;
      return { ap: { ...row, step } };
    });
    if ("error" in decision) throw decision.error;
    const ap = decision.ap;
    const result = await executeStep(db, {
      ctx, runId: ap.run_id, toolName: ap.step.tool_name, rawInput: ap.step.input, idempotencyKey: `approval:${id}`,
      noMemory: false, approvedApprovalId: id, existingStepId: ap.step.id, now,
    });
    // Jeśli wykonanie nie zużyło zgody (np. STOP ALL), unieważnij ją — nie zostaje "wisząca".
    await db.tx(ctx.userId, async (t) => {
      await t.sys(`update public.approvals set status = 'invalidated' where id = $1 and status = 'approved'`, [id]);
      await finalizeRun(t, ap.run_id, ctx.userId);
    });
    return result;
  });

  app.post("/v1/approvals/:id/reject", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    return db.tx(ctx.userId, async (t) => {
      const row = (await t.sys<{ run_id: string; step_id: string; status: string }>(`select run_id, step_id, status from public.approvals where id = $1 and user_id = $2 for update`, [id, ctx.userId]))[0];
      if (!row) throw notFound("Zgoda");
      if (row.status !== "pending") throw new AppError("approval_not_pending", 409, `Ta zgoda ma status: ${row.status}.`);
      await t.sys(`update public.approvals set status = 'rejected', decided_at = now() where id = $1`, [id]);
      await t.sys(`update public.agent_steps set status = 'cancelled', user_message = 'Odrzucone przez użytkownika.', finished_at = now() where id = $1`, [row.step_id]);
      await finalizeRun(t, row.run_id, ctx.userId);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "approval.rejected", targetType: "approval", targetId: id, runId: row.run_id, correlationId: ctx.correlationId });
      return { approval_id: id, status: "rejected", message: "Odrzucono — nic nie zostało wykonane." };
    });
  });

  /** STOP ALL AGENTS (spec §36): blokada w backendzie + anulowanie możliwych kroków. Wykonane działania nie są cofane. */
  app.post("/v1/control/stop-all", async (req) => {
    const ctx = await deps.ctx(req);
    return db.tx(ctx.userId, async (t) => {
      await t.sys(`update public.agent_controls set stopped = true, stopped_at = now(), updated_at = now() where user_id = $1`, [ctx.userId]);
      const runs = await t.sys(`update public.agent_runs set status = 'cancelled', finished_at = now() where user_id = $1 and status in ('pending','planning','awaiting_approval','queued','running') returning id`, [ctx.userId]);
      const steps = await t.sys(`update public.agent_steps set status = 'cancelled', finished_at = now() where user_id = $1 and status in ('pending','awaiting_approval','queued') returning id`, [ctx.userId]);
      const approvals = await t.sys(`update public.approvals set status = 'invalidated', decided_at = now() where user_id = $1 and status in ('pending','approved') returning id`, [ctx.userId]);
      const workflows = await t.sys(`update public.workflows set status = 'paused' where user_id = $1 and status = 'active' returning id`, [ctx.userId]);
      const jobs = await t.sys(`update public.job_queue set status = 'cancelled' where user_id = $1 and status = 'queued' and kind in ('run.execute','workflow.run') returning id`, [ctx.userId]);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "control.stop_all", correlationId: ctx.correlationId, metadata: { runs: runs.length, steps: steps.length, approvals: approvals.length, workflows: workflows.length, jobs: jobs.length } });
      return {
        stopped: true,
        cancelled_runs: runs.length, cancelled_steps: steps.length, invalidated_approvals: approvals.length, paused_workflows: workflows.length, cancelled_jobs: jobs.length,
        message: "Zatrzymano agentów: nowe działania są zablokowane. Wykonane już działania nie zostały automatycznie cofnięte. Przypomnienia, które sam(a) ustawiłeś(-aś), nadal działają. Aby wznowić, użyj „Wznów”.",
      };
    });
  });

  app.post("/v1/control/resume", async (req) => {
    const ctx = await deps.ctx(req);
    return db.tx(ctx.userId, async (t) => {
      await t.sys(`update public.agent_controls set stopped = false, resumed_at = now(), updated_at = now() where user_id = $1`, [ctx.userId]);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "control.resume", correlationId: ctx.correlationId });
      return { stopped: false, message: "Agenci wznowieni. Wstrzymane automatyzacje włącz ręcznie w ich ustawieniach." };
    });
  });
}
