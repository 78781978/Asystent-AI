/**
 * VERO CORE — orchestrator poleceń (spec §3, §6, §23).
 * intencja (router deterministyczny → opcjonalnie LLM) → plan → executor (policy/zgody/RLS) → raport z FAKTYCZNYCH wyników.
 * Odpowiedź tekstowa jest składana deterministycznie z wyników kroków — asystent nie może „obiecać” wykonania.
 */
import { randomUUID } from "node:crypto";
import type { CommandRequest, CommandResponse, StepView } from "@vero/contracts";
import { routeCommand, buildMemoryContext, type PlannedCall } from "@vero/domain";
import type { Db } from "../db.js";
import type { RequestContext } from "../auth.js";
import { AppError } from "../lib/errors.js";
import { createRun, executeStep, finalizeRun, type StepResult } from "./executor.js";
import type { LlmPlanner } from "./llmPlanner.js";
import { searchMemory } from "../tools/registry.js";
import { audit } from "./audit.js";

export interface OrchestratorDeps {
  db: Db;
  planner: LlmPlanner;
  now?: () => Date;
}

export async function handleCommand(deps: OrchestratorDeps, ctx: RequestContext, req: CommandRequest): Promise<CommandResponse> {
  const { db } = deps;
  const now = deps.now?.() ?? new Date();
  const timezone = req.timezone ?? ctx.timezone;
  const cmdKey = req.idempotency_key ?? randomUUID();

  // Idempotencja całego polecenia (np. ponowienie z aplikacji po utracie sieci)
  if (req.idempotency_key) {
    const prev = await db.tx(ctx.userId, (t) =>
      t.sys<{ result: CommandResponse | null; status: string }>(
        `select result, status from public.action_idempotency where user_id = $1 and idempotency_key = $2 and tool_name = '__command__'`,
        [ctx.userId, `cmd:${req.idempotency_key}`],
      ),
    );
    if (prev[0]?.status === "completed" && prev[0].result) return prev[0].result;
  }

  // Rozmowa + preferencje
  const { conversationId, prefs, assistantName } = await db.tx(ctx.userId, async (t) => {
    let convId = req.conversation_id ?? null;
    if (convId) {
      const c = await t.user<{ id: string }>(`select id from public.conversations where id = $1 and workspace_id = $2`, [convId, ctx.workspaceId]);
      if (!c[0]) throw new AppError("conversation_not_found", 404, "Rozmowa nie istnieje.");
    } else {
      convId = (await t.user<{ id: string }>(
        `insert into public.conversations (workspace_id, user_id, channel, title, memory_mode) values ($1,$2,$3,$4,$5) returning id`,
        [ctx.workspaceId, ctx.userId, req.source, req.text.slice(0, 80), req.no_memory ? "no_memory" : "normal"],
      ))[0]!.id;
    }
    await t.user(`insert into public.messages (conversation_id, workspace_id, user_id, role, content) values ($1,$2,$3,'user',$4)`, [convId, ctx.workspaceId, ctx.userId, req.text]);
    const p = (await t.sys<{ morning: string | null; memory_enabled: boolean; memory_mode: string; name: string }>(
      `select to_char(p.default_morning_time,'HH24:MI') as morning, p.memory_enabled, c.memory_mode, a.name
         from public.user_preferences p join public.assistant_profiles a on a.user_id = p.user_id
         join public.conversations c on c.id = $2 where p.user_id = $1`,
      [ctx.userId, convId],
    ))[0]!;
    return { conversationId: convId, prefs: p, assistantName: p.name };
  });

  // 1. Router deterministyczny
  const routed = routeCommand(req.text, { now, timezone, morningTime: prefs.morning });
  let noMemory = req.no_memory || prefs.memory_mode === "no_memory" || routed.noMemoryRequested;
  if (routed.noMemoryRequested) {
    await db.tx(ctx.userId, (t) => t.user(`update public.conversations set memory_mode = 'no_memory' where id = $1`, [conversationId]));
    noMemory = true;
  }
  let calls: PlannedCall[] = routed.calls;
  let planner: CommandResponse["planner"] = req.source === "voice" ? "voice_agent" : "deterministic";
  let llmReply: string | null = null;
  const notes: string[] = [];

  // 2. LLM tylko dla nierozpoznanych fragmentów (oszczędność kosztów, §47)
  if (routed.unrecognized.length) {
    if (deps.planner.configured) {
      try {
        const memoryItems = noMemory || !prefs.memory_enabled ? [] : await db.tx(ctx.userId, (t) => searchMemory(t, { workspaceId: ctx.workspaceId, now }, routed.unrecognized.join(" "), 5, false));
        const plan = await deps.planner.plan({
          text: routed.unrecognized.join(". "),
          timezone,
          nowIso: now.toISOString(),
          memoryContext: buildMemoryContext(memoryItems),
          assistantName,
        });
        calls = [...calls, ...plan.calls.map((c) => ({ ...c, source: "llm" }))];
        llmReply = plan.reply;
        planner = "llm";
        await db.tx(ctx.userId, (t) =>
          t.sys(
            `insert into public.usage_events (user_id, workspace_id, kind, provider, quantity, cost_micros, cost_is_estimate)
             values ($1,$2,'llm_input_tokens','anthropic',$3,0,true), ($1,$2,'llm_output_tokens','anthropic',$4,0,true)`,
            [ctx.userId, ctx.workspaceId, plan.usage.input_tokens, plan.usage.output_tokens],
          ),
        );
      } catch {
        notes.push("Nie udało się połączyć z modelem AI — tej części polecenia nie wykonałem. Spróbuj ponownie lub sformułuj prościej.");
      }
    } else {
      notes.push(`Nie rozpoznałem polecenia: „${routed.unrecognized.join("”, „")}”. W trybie bez modelu AI rozumiem m.in.: zapisz notatkę, dodaj zadanie, przypomnij mi…, zapamiętaj…, co pamiętasz, plan dnia.`);
    }
  }

  // 3. Wykonanie kroków — sekwencyjnie (operacje zmieniające stan są serializowane)
  const runId = await createRun(db, ctx, { source: req.source, inputText: req.text, conversationId, planner });
  const results: StepResult[] = [];
  for (const [i, call] of calls.entries()) {
    try {
      results.push(await executeStep(db, { ctx, runId, toolName: call.tool, rawInput: call.input, idempotencyKey: `${cmdKey}:${i}`, noMemory, now }));
    } catch (e) {
      if (e instanceof AppError && e.code === "run_cancelled") break;
      throw e;
    }
  }

  // 4. Raport z rzeczywistych wyników
  const reply = composeReply({ results, clarifications: routed.clarifications, notes, wantsReport: routed.wantsReport, greeting: routed.greeting, llmReply, assistantName, noMemory: routed.noMemoryRequested });
  const deviceActions = results
    .filter((r) => r.tool === "device_action" && r.status === "accepted")
    .map((r) => (r.data as { device_action: CommandResponse["device_actions"][number] }).device_action);

  const response = await db.tx(ctx.userId, async (t) => {
    const status = await finalizeRun(t, runId, ctx.userId, reply.slice(0, 1000));
    await t.user(`insert into public.messages (conversation_id, workspace_id, user_id, role, content, run_id) values ($1,$2,$3,'assistant',$4,$5)`, [conversationId, ctx.workspaceId, ctx.userId, reply, runId]);
    await t.user(`update public.conversations set updated_at = now() where id = $1`, [conversationId]);
    const steps = await t.sys<StepView>(
      `select id, seq, tool_name, risk, status, user_message, output, approval_id, error_code from public.agent_steps where run_id = $1 order by seq`,
      [runId],
    );
    const resp: CommandResponse = {
      run_id: runId, conversation_id: conversationId, status: status as CommandResponse["status"], reply,
      steps, clarifications: routed.clarifications, device_actions: deviceActions, planner,
    };
    if (req.idempotency_key) {
      await t.sys(
        `insert into public.action_idempotency (user_id, idempotency_key, tool_name, request_hash, status, result) values ($1,$2,'__command__',$3,'completed',$4)
         on conflict (user_id, idempotency_key) do nothing`,
        [ctx.userId, `cmd:${req.idempotency_key}`, req.text.length.toString(), JSON.stringify(resp)],
      );
    }
    await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "command.handled", targetType: "run", targetId: runId, runId, correlationId: ctx.correlationId, metadata: { status, steps: steps.length, planner } });
    return resp;
  });
  return response;
}

export function composeReply(a: {
  results: StepResult[]; clarifications: string[]; notes: string[]; wantsReport: boolean; greeting: boolean;
  llmReply: string | null; assistantName: string; noMemory: boolean;
}): string {
  const lines: string[] = [];
  if (a.greeting) lines.push("Cześć!");
  if (a.noMemory) lines.push("Dobrze — w tej rozmowie niczego nie zapisuję w pamięci.");
  for (const r of a.results) lines.push(r.userMessage);
  const failed = a.results.filter((r) => r.status === "failed" || r.status === "denied" || r.status === "unsupported");
  const ok = a.results.filter((r) => r.status === "succeeded");
  if (failed.length && ok.length) lines.push(`Wykonano ${ok.length} z ${a.results.length} działań — sprawdź szczegóły powyżej.`);
  if (a.wantsReport) {
    const saved = ok.filter((r) => ["create_note", "create_task", "create_reminder", "propose_memory"].includes(r.tool));
    lines.push(saved.length ? `Podsumowanie: zapisano ${saved.length} ${saved.length === 1 ? "element" : saved.length < 5 ? "elementy" : "elementów"}.` : "Podsumowanie: w tym poleceniu niczego nie zapisano.");
  }
  if (a.llmReply && !a.results.length) lines.push(a.llmReply);
  lines.push(...a.clarifications, ...a.notes);
  if (!lines.length || (lines.length === 1 && a.greeting)) lines.push("W czym mogę pomóc?");
  return lines.join("\n");
}
