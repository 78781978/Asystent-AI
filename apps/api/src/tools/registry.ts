/**
 * Tool Registry (spec §6, Załącznik A). Jedno źródło narzędzi dla czatu tekstowego, agenta głosowego i workflow.
 * Każde narzędzie: nazwa, wersja, schemat Zod, ryzyko, efekt, scope, timeout, limit kosztu, podgląd do zgody.
 * Dane użytkownika zapisujemy przez tx.user(...) => RLS egzekwowane przez Postgres.
 */
import { DateTime } from "luxon";
import {
  CreateNoteInput, UpdateNoteInput, ListNotesInput, DeleteNoteInput,
  CreateTaskInput, UpdateTaskInput, SearchTasksInput, DeleteTaskInput,
  CreateReminderInput, UpdateReminderInput, CancelReminderInput, ListRemindersInput,
  ProposeMemoryInput, RetrieveMemoryInput, DeleteMemoryInput,
  GetDayPlanInput, GetRunStatusInput, SendEmailInput, DeviceActionInput,
  type ToolName,
} from "@vero/contracts";
import { classifyMemorySensitivity, formatPolishDateTime, looksLikeContradiction, rankMemories } from "@vero/domain";
import { defineTool, type ToolDefinition, type ToolContext } from "./types.js";
import type { Tx } from "../db.js";
import { sendEmailViaIntegration } from "../services/integrations.js";

const when = (iso: string, tz: string, now: Date, allDay = false) => formatPolishDateTime(iso, tz, now, allDay);

// ---------------------------------------------------------------------------
// Notatki
// ---------------------------------------------------------------------------
const createNote = defineTool({
  name: "create_note", version: 1, risk: "R1", effect: "write_internal", scopes: ["notes:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Tworzy notatkę lub pomysł. Tryb 'exact' zachowuje wierny tekst źródłowy.",
  input: CreateNoteInput,
  async execute(input, ctx, tx) {
    const title = input.title || input.body.split("\n")[0]!.slice(0, 120) || "Notatka";
    const rows = await tx.user<{ id: string; title: string; created_at: Date }>(
      `insert into public.notes (workspace_id, user_id, title, body, source_text, mode, tags, is_idea, pinned, project_id, client_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       on conflict (user_id, client_id) where client_id is not null do update set updated_at = public.notes.updated_at
       returning id, title, created_at`,
      [ctx.workspaceId, ctx.userId, title, input.body, input.source_text ?? null, input.mode, input.tags, input.is_idea, input.pinned, input.project_id ?? null, input.client_id ?? null],
    );
    const note = rows[0]!;
    return { status: "succeeded", data: { note_id: note.id, title: note.title }, externalId: note.id, userMessage: `Zapisano ${input.is_idea ? "pomysł" : "notatkę"} „${note.title}”.` };
  },
});

const updateNote = defineTool({
  name: "update_note", version: 1, risk: "R1", effect: "write_internal", scopes: ["notes:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Aktualizuje notatkę (wersjonowanie automatyczne).",
  input: UpdateNoteInput,
  async execute(input, ctx, tx) {
    const rows = await tx.user<{ id: string; title: string; version: number }>(
      `update public.notes set title = coalesce($2, title), body = coalesce($3, body), tags = coalesce($4, tags), pinned = coalesce($5, pinned)
        where id = $1 and deleted_at is null and ($6::int is null or version = $6) returning id, title, version`,
      [input.note_id, input.title ?? null, input.body ?? null, input.tags ?? null, input.pinned ?? null, input.expected_version ?? null],
    );
    if (!rows[0]) return { status: "failed", errorCode: input.expected_version ? "version_conflict_or_not_found" : "not_found", userMessage: "Nie znaleziono notatki lub została w międzyczasie zmieniona." };
    return { status: "succeeded", data: rows[0], externalId: rows[0].id, userMessage: `Zaktualizowano notatkę „${rows[0].title}”.` };
  },
});

const listNotes = defineTool({
  name: "list_notes", version: 1, risk: "R1", effect: "read", scopes: ["notes:read"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Wyszukuje notatki użytkownika.",
  input: ListNotesInput,
  async execute(input, ctx, tx) {
    const rows = await tx.user(
      `select id, title, left(body, 300) as excerpt, is_idea, pinned, updated_at from public.notes
        where workspace_id = $1 and deleted_at is null
          and ($2::text is null or fts @@ plainto_tsquery('simple', $2) or title ilike '%' || $2 || '%')
        order by pinned desc, updated_at desc limit $3`,
      [ctx.workspaceId, input.query || null, input.limit],
    );
    return { status: "succeeded", data: { notes: rows }, userMessage: rows.length ? `Znaleziono ${rows.length} notatek.` : "Nie znaleziono notatek." };
  },
});

const deleteNote = defineTool({
  name: "delete_note", version: 1, risk: "R1", effect: "write_internal", scopes: ["notes:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Przenosi notatkę do kosza (soft delete).",
  input: DeleteNoteInput,
  async execute(input, _ctx, tx) {
    const rows = await tx.user<{ id: string; title: string }>(`update public.notes set deleted_at = now() where id = $1 and deleted_at is null returning id, title`, [input.note_id]);
    if (!rows[0]) return { status: "failed", errorCode: "not_found", userMessage: "Nie znaleziono notatki." };
    return { status: "succeeded", data: rows[0], userMessage: `Usunięto notatkę „${rows[0].title}”.` };
  },
});

// ---------------------------------------------------------------------------
// Zadania
// ---------------------------------------------------------------------------
const createTask = defineTool({
  name: "create_task", version: 1, risk: "R1", effect: "write_internal", scopes: ["tasks:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Tworzy zadanie. Termin (due) to deadline, nie zaplanowany blok czasu.",
  input: CreateTaskInput,
  async execute(input, ctx, tx) {
    const rows = await tx.user<{ id: string; title: string; due_at: Date | null }>(
      `insert into public.tasks (workspace_id, user_id, title, description, priority, due_at, due_timezone, due_all_day, estimate_minutes, tags, context, recurrence_rule, project_id, parent_task_id, client_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       on conflict (user_id, client_id) where client_id is not null do update set updated_at = public.tasks.updated_at
       returning id, title, due_at`,
      [ctx.workspaceId, ctx.userId, input.title, input.description ?? null, input.priority, input.due?.at ?? null, input.due?.timezone ?? null, input.due?.all_day ?? false,
        input.estimate_minutes ?? null, input.tags, input.context, input.recurrence ?? null, input.project_id ?? null, input.parent_task_id ?? null, input.client_id ?? null],
    );
    const t = rows[0]!;
    const due = input.due ? ` z terminem: ${when(input.due.at, input.due.timezone, ctx.now, input.due.all_day)}` : "";
    return { status: "succeeded", data: { task_id: t.id, title: t.title, due_at: input.due?.at ?? null }, externalId: t.id, userMessage: `Dodano zadanie „${t.title}”${due}.` };
  },
});

const updateTask = defineTool({
  name: "update_task", version: 1, risk: "R1", effect: "write_internal", scopes: ["tasks:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Zmienia zadanie (status, termin, priorytet).",
  input: UpdateTaskInput,
  async execute(input, _ctx, tx) {
    const sets: string[] = [];
    const params: unknown[] = [input.task_id];
    const add = (sql: string, v: unknown) => { params.push(v); sets.push(sql.replace("?", `$${params.length}`)); };
    if (input.title !== undefined) add("title = ?", input.title);
    if (input.description !== undefined) add("description = ?", input.description);
    if (input.priority !== undefined) add("priority = ?", input.priority);
    if (input.status !== undefined) {
      add("status = ?", input.status);
      sets.push(input.status === "done" ? "completed_at = now()" : "completed_at = null");
    }
    if (input.due !== undefined) {
      add("due_at = ?", input.due?.at ?? null);
      add("due_timezone = ?", input.due?.timezone ?? null);
      add("due_all_day = ?", input.due?.all_day ?? false);
    }
    if (!sets.length) return { status: "failed", errorCode: "nothing_to_update", userMessage: "Brak zmian do zapisania." };
    params.push(input.expected_version ?? null);
    const rows = await tx.user<{ id: string; title: string; status: string; version: number }>(
      `update public.tasks set ${sets.join(", ")}, version = version + 1
        where id = $1 and deleted_at is null and ($${params.length}::int is null or version = $${params.length})
        returning id, title, status, version`,
      params,
    );
    if (!rows[0]) return { status: "failed", errorCode: "not_found_or_conflict", userMessage: "Nie znaleziono zadania lub zostało w międzyczasie zmienione." };
    const r = rows[0];
    return { status: "succeeded", data: r, externalId: r.id, userMessage: r.status === "done" ? `Oznaczono „${r.title}” jako wykonane.` : `Zaktualizowano zadanie „${r.title}”.` };
  },
});

const searchTasks = defineTool({
  name: "search_tasks", version: 1, risk: "R1", effect: "read", scopes: ["tasks:read"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Wyszukuje zadania (tekst, status, termin).",
  input: SearchTasksInput,
  async execute(input, ctx, tx) {
    const rows = await tx.user(
      `select id, title, status, priority, due_at, due_all_day, due_timezone from public.tasks
        where workspace_id = $1 and deleted_at is null
          and ($2::text is null or fts @@ plainto_tsquery('simple', $2) or title ilike '%' || $2 || '%')
          and ($3::text[] is null or status = any($3))
          and ($4::timestamptz is null or due_at <= $4)
        order by (due_at is null), due_at, priority limit $5`,
      [ctx.workspaceId, input.query || null, input.status ?? null, input.due_before ?? null, input.limit],
    );
    return { status: "succeeded", data: { tasks: rows }, userMessage: rows.length ? `Znaleziono ${rows.length} zadań.` : "Brak pasujących zadań." };
  },
});

const deleteTask = defineTool({
  name: "delete_task", version: 1, risk: "R1", effect: "write_internal", scopes: ["tasks:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Usuwa zadanie (soft delete).",
  input: DeleteTaskInput,
  async execute(input, _ctx, tx) {
    const rows = await tx.user<{ id: string; title: string }>(`update public.tasks set deleted_at = now() where id = $1 and deleted_at is null returning id, title`, [input.task_id]);
    if (!rows[0]) return { status: "failed", errorCode: "not_found", userMessage: "Nie znaleziono zadania." };
    return { status: "succeeded", data: rows[0], userMessage: `Usunięto zadanie „${rows[0].title}”.` };
  },
});

// ---------------------------------------------------------------------------
// Przypomnienia
// ---------------------------------------------------------------------------
const createReminder = defineTool({
  name: "create_reminder", version: 1, risk: "R1", effect: "write_internal", scopes: ["reminders:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Tworzy przypomnienie o konkretnym czasie (ISO z offsetem + strefa IANA).",
  input: CreateReminderInput,
  async execute(input, ctx, tx) {
    if (new Date(input.remind_at).getTime() <= ctx.now.getTime()) {
      return { status: "failed", errorCode: "in_past", userMessage: "Termin przypomnienia już minął — podaj przyszłą datę." };
    }
    const rows = await tx.user<{ id: string; title: string; remind_at: Date }>(
      `insert into public.reminders (workspace_id, user_id, title, body, remind_at, timezone, kind, recurrence_rule, task_id, sensitive, client_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       on conflict (user_id, client_id) where client_id is not null do update set updated_at = public.reminders.updated_at
       returning id, title, remind_at`,
      [ctx.workspaceId, ctx.userId, input.title, input.body ?? null, input.remind_at, input.timezone, input.kind, input.recurrence ?? null, input.task_id ?? null, input.sensitive, input.client_id ?? null],
    );
    const r = rows[0]!;
    const devices = await tx.sys<{ n: string }>(
      `select count(*)::text as n from public.devices where user_id = $1 and revoked_at is null and push_token is not null and notifications_permission = 'granted'`,
      [ctx.userId],
    );
    const canDeliver = Number(devices[0]?.n ?? 0) > 0;
    const whenText = when(r.remind_at.toISOString(), input.timezone, ctx.now);
    return {
      status: "succeeded",
      data: { reminder_id: r.id, title: r.title, remind_at: r.remind_at.toISOString(), timezone: input.timezone, push_delivery_available: canDeliver },
      externalId: r.id,
      userMessage: `Ustawiono przypomnienie „${r.title}” na ${whenText}.${canDeliver ? "" : " Uwaga: brak urządzenia z włączonymi powiadomieniami — przypomnienie zobaczysz w aplikacji."}`,
    };
  },
});

const updateReminder = defineTool({
  name: "update_reminder", version: 1, risk: "R1", effect: "write_internal", scopes: ["reminders:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Zmienia termin/status przypomnienia (przełóż, wykonane, anuluj).",
  input: UpdateReminderInput,
  async execute(input, ctx, tx) {
    if (input.remind_at && new Date(input.remind_at).getTime() <= ctx.now.getTime()) {
      return { status: "failed", errorCode: "in_past", userMessage: "Nowy termin już minął." };
    }
    const rows = await tx.user<{ id: string; title: string; remind_at: Date; timezone: string; status: string }>(
      `update public.reminders set title = coalesce($2, title), remind_at = coalesce($3, remind_at), timezone = coalesce($4, timezone), status = coalesce($5, status)
        where id = $1 returning id, title, remind_at, timezone, status`,
      [input.reminder_id, input.title ?? null, input.remind_at ?? null, input.timezone ?? null, input.status ?? null],
    );
    if (!rows[0]) return { status: "failed", errorCode: "not_found", userMessage: "Nie znaleziono przypomnienia." };
    const r = rows[0];
    const msg = r.status === "cancelled" ? `Anulowano przypomnienie „${r.title}”.` : r.status === "done" ? `Oznaczono „${r.title}” jako wykonane.` : `Przypomnienie „${r.title}” ustawiono na ${when(r.remind_at.toISOString(), r.timezone, ctx.now)}.`;
    return { status: "succeeded", data: { ...r, remind_at: r.remind_at.toISOString() }, externalId: r.id, userMessage: msg };
  },
});

const cancelReminder = defineTool({
  name: "cancel_reminder", version: 1, risk: "R1", effect: "write_internal", scopes: ["reminders:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Anuluje przypomnienie.",
  input: CancelReminderInput,
  async execute(input, ctx, tx) {
    return updateReminder.execute({ reminder_id: input.reminder_id, status: "cancelled" }, ctx, tx);
  },
});

const listReminders = defineTool({
  name: "list_reminders", version: 1, risk: "R1", effect: "read", scopes: ["reminders:read"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Lista przypomnień.",
  input: ListRemindersInput,
  async execute(input, ctx, tx) {
    const rows = await tx.user(
      `select id, title, remind_at, timezone, status, kind, recurrence_rule from public.reminders
        where workspace_id = $1 and ($2::text is null or status = $2) order by remind_at limit $3`,
      [ctx.workspaceId, input.status ?? null, input.limit],
    );
    return { status: "succeeded", data: { reminders: rows }, userMessage: rows.length ? `Masz ${rows.length} przypomnień.` : "Brak przypomnień." };
  },
});

// ---------------------------------------------------------------------------
// Pamięć
// ---------------------------------------------------------------------------
async function memoryGuard(ctx: ToolContext, category: string): Promise<string | null> {
  if (ctx.noMemory) return "Ta rozmowa jest w trybie bez pamięci — niczego nie zapisuję.";
  if (!ctx.prefs.memoryEnabled) return "Pamięć długoterminowa jest wyłączona w ustawieniach.";
  if (ctx.prefs.memoryDisabledCategories.includes(category)) return `Kategoria pamięci „${category}” jest wyłączona.`;
  return null;
}

const proposeMemory = defineTool({
  name: "propose_memory", version: 1, risk: "R1", effect: "write_internal", scopes: ["memory:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Zapisuje informację w pamięci: jawne polecenie użytkownika => potwierdzona; propozycja asystenta => do zatwierdzenia.",
  input: ProposeMemoryInput,
  async execute(input, ctx, tx) {
    const guard = await memoryGuard(ctx, input.category);
    if (guard) return { status: "failed", errorCode: "memory_disabled", userMessage: guard };
    const verdict = classifyMemorySensitivity(input.content);
    if (verdict.kind === "forbidden_secret") {
      return { status: "failed", errorCode: "secret_not_allowed", userMessage: "Nie zapisuję haseł, PIN-ów, numerów kart ani kluczy w pamięci AI. Do takich danych użyj menedżera haseł." };
    }
    let sensitive = false;
    if (verdict.kind === "sensitive") {
      const consent = await tx.user<{ granted: boolean }>(
        `select granted from public.consent_records where user_id = $1 and consent_type = 'sensitive_memory' and revoked_at is null order by granted_at desc limit 1`,
        [ctx.userId],
      );
      if (!consent[0]?.granted) {
        return { status: "failed", errorCode: "sensitive_requires_consent", userMessage: `To wygląda na dane wrażliwe (${verdict.category}). Zapiszę je tylko po wyraźnej zgodzie w Ustawieniach → Prywatność.` };
      }
      sensitive = true;
    }
    // Wykrywanie sprzeczności z potwierdzonymi faktami w tej samej warstwie.
    const similar = await tx.user<{ id: string; content: string }>(
      `select id, content from public.memory_items
        where workspace_id = $1 and status = 'confirmed' and layer = $2 and similarity(content, $3) > 0.2
        order by similarity(content, $3) desc limit 5`,
      [ctx.workspaceId, input.layer, input.content],
    );
    const exact = similar.find((s) => s.content.trim().toLowerCase() === input.content.trim().toLowerCase());
    if (exact) return { status: "succeeded", data: { memory_id: exact.id, status: "confirmed", duplicate: true }, externalId: exact.id, userMessage: "Już to pamiętam." };
    const conflict = similar.find((s) => looksLikeContradiction(s.content, input.content));
    const status = conflict ? "proposed" : input.explicit ? "confirmed" : "proposed";
    const rows = await tx.user<{ id: string }>(
      `insert into public.memory_items (workspace_id, user_id, layer, category, content, source_type, confidence, status, sensitive, supersedes_id, project_id, source_conversation_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,(select conversation_id from public.agent_runs where id = $12))
       returning id`,
      [ctx.workspaceId, ctx.userId, input.layer, input.category, input.content, input.explicit ? "user_explicit" : "assistant_proposal", input.explicit ? 1 : 0.6, status, sensitive, conflict?.id ?? null, input.project_id ?? null, ctx.runId],
    );
    const id = rows[0]!.id;
    if (conflict) {
      return { status: "succeeded", data: { memory_id: id, status, conflicts_with: conflict.id }, externalId: id, userMessage: `To może zastąpić wcześniejszą informację: „${conflict.content}”. Zapisano jako propozycję — potwierdź zmianę w Pamięci.` };
    }
    return { status: "succeeded", data: { memory_id: id, status }, externalId: id, userMessage: status === "confirmed" ? `Zapamiętano: „${input.content}”.` : `Proponuję zapamiętać: „${input.content}” — potwierdź w Pamięci.` };
  },
});

export async function searchMemory(tx: Tx, ctx: Pick<ToolContext, "workspaceId" | "now">, query: string, limit: number, includeProposed: boolean) {
  const statuses = includeProposed ? ["confirmed", "proposed"] : ["confirmed"];
  const rows = await tx.user<{ id: string; content: string; category: string; layer: string; status: "confirmed" | "proposed"; confidence: string; updated_at: Date; text_score: number; created_at: Date; source_type: string }>(
    query
      ? `select id, content, category, layer, status, confidence, updated_at, created_at, source_type,
                greatest(ts_rank(fts, plainto_tsquery('simple', $3)) * 2, similarity(content, $3), word_similarity($3, content)) as text_score
           from public.memory_items
          where workspace_id = $1 and status = any($2) and (expires_at is null or expires_at > now())
            and (fts @@ plainto_tsquery('simple', $3) or word_similarity($3, content) > 0.3 or similarity(content, $3) > 0.15)
          order by text_score desc limit 50`
      : `select id, content, category, layer, status, confidence, updated_at, created_at, source_type, 1.0 as text_score
           from public.memory_items
          where workspace_id = $1 and status = any($2) and (expires_at is null or expires_at > now())
          order by updated_at desc limit 50`,
    query ? [ctx.workspaceId, statuses, query] : [ctx.workspaceId, statuses],
  );
  return rankMemories(
    rows.map((r) => ({ ...r, textScore: Math.min(1, Number(r.text_score)), updatedAt: new Date(r.updated_at), confidence: Number(r.confidence) })),
    ctx.now,
    limit,
  ).map(({ id, content, category, layer, status, score, created_at, source_type }) => ({ id, content, category, layer, status, score: Number(score.toFixed(3)), created_at, source_type }));
}

const retrieveMemory = defineTool({
  name: "retrieve_memory", version: 1, risk: "R1", effect: "read", scopes: ["memory:read"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Wyszukuje w pamięci użytkownika (pełnotekstowo + trigramy + ranking aktualności).",
  input: RetrieveMemoryInput,
  async execute(input, ctx, tx) {
    if (ctx.noMemory) return { status: "succeeded", data: { items: [] }, userMessage: "Ta rozmowa jest w trybie bez pamięci." };
    if (!ctx.prefs.memoryEnabled) return { status: "succeeded", data: { items: [] }, userMessage: "Pamięć długoterminowa jest wyłączona." };
    const items = await searchMemory(tx, ctx, input.query, input.limit, input.include_proposed);
    if (!items.length) return { status: "succeeded", data: { items }, userMessage: input.query ? `Nie mam zapisanych informacji o: ${input.query}.` : "Nie mam jeszcze zapisanych informacji o Tobie." };
    return { status: "succeeded", data: { items }, userMessage: `Pamiętam:\n${items.map((i) => `• ${i.content}`).join("\n")}` };
  },
});

const deleteMemory = defineTool({
  name: "delete_memory", version: 1, risk: "R1", effect: "write_internal", scopes: ["memory:write"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Usuwa (tombstone, bez treści) lub archiwizuje wpis pamięci — po id lub najlepszym dopasowaniu zapytania.",
  input: DeleteMemoryInput,
  async execute(input, ctx, tx) {
    let target: { id: string; content: string } | undefined;
    if (input.memory_id) {
      target = (await tx.user<{ id: string; content: string }>(`select id, content from public.memory_items where id = $1 and status <> 'deleted'`, [input.memory_id]))[0];
    } else if (input.query) {
      const found = await searchMemory(tx, ctx, input.query, 3, true);
      if (found.length > 1 && found[0]!.score - found[1]!.score < 0.02) {
        return { status: "failed", errorCode: "ambiguous", data: { candidates: found }, userMessage: `Pasuje kilka wpisów: ${found.map((f) => `„${f.content}”`).join(", ")}. Który usunąć?` };
      }
      target = found[0];
    }
    if (!target) return { status: "failed", errorCode: "not_found", userMessage: "Nie znalazłem takiej informacji w pamięci." };
    const newStatus = input.mode === "archive" ? "archived" : "deleted";
    await tx.user(`update public.memory_items set status = $2 where id = $1`, [target.id, newStatus]);
    return {
      status: "succeeded",
      data: { memory_id: target.id, status: newStatus },
      externalId: target.id,
      userMessage: newStatus === "deleted" ? `Usunięto z pamięci: „${target.content}”.` : `Zarchiwizowano: „${target.content}”.`,
    };
  },
});

// ---------------------------------------------------------------------------
// Plan dnia, status przebiegu
// ---------------------------------------------------------------------------
const getDayPlan = defineTool({
  name: "get_day_plan", version: 1, risk: "R1", effect: "read", scopes: ["tasks:read", "reminders:read", "calendar:read"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Plan dnia: zadania z terminem, przypomnienia, wydarzenia i zaległości.",
  input: GetDayPlanInput,
  async execute(input, ctx, tx) {
    const day = input.date ? DateTime.fromISO(input.date, { zone: ctx.timezone }) : DateTime.fromJSDate(ctx.now, { zone: ctx.timezone });
    const start = day.startOf("day").toISO()!;
    const end = day.endOf("day").toISO()!;
    // zapytania sekwencyjnie: jedna transakcja = jedno połączenie
    const tasks = await tx.user<{ title: string }>(`select id, title, priority, due_at, due_all_day, status from public.tasks where workspace_id = $1 and deleted_at is null and status in ('todo','in_progress') and due_at between $2 and $3 order by due_all_day, due_at, priority`, [ctx.workspaceId, start, end]);
    const reminders = await tx.user(`select id, title, remind_at from public.reminders where workspace_id = $1 and status = 'active' and remind_at between $2 and $3 order by remind_at`, [ctx.workspaceId, start, end]);
    const events = await tx.user(`select id, title, starts_at, ends_at, all_day, location from public.calendar_events where workspace_id = $1 and starts_at <= $3 and ends_at >= $2 order by starts_at`, [ctx.workspaceId, start, end]);
    const overdue = await tx.user<{ n: string }>(`select count(*)::text as n from public.tasks where workspace_id = $1 and deleted_at is null and status in ('todo','in_progress') and due_at < $2`, [ctx.workspaceId, start]);
    const overdueCount = Number(overdue[0]?.n ?? 0);
    const parts: string[] = [];
    if (events.length) parts.push(`${events.length} wydarzeń`);
    if (tasks.length) parts.push(`${tasks.length} zadań`);
    if (reminders.length) parts.push(`${reminders.length} przypomnień`);
    const label = day.setLocale("pl").toFormat("cccc d MMMM");
    const summary = parts.length ? `Na ${label} masz: ${parts.join(", ")}.` : `Na ${label} nie masz nic zaplanowanego.`;
    const titles = tasks.slice(0, 5).map((t) => `• ${t.title}`).join("\n");
    return {
      status: "succeeded",
      data: { date: day.toISODate(), tasks, reminders, events, overdue_count: overdueCount },
      userMessage: `${summary}${titles ? `\n${titles}` : ""}${overdueCount ? `\nZaległe zadania: ${overdueCount}.` : ""}`,
    };
  },
});

const getRunStatus = defineTool({
  name: "get_run_status", version: 1, risk: "R1", effect: "read", scopes: ["runs:read"], timeoutMs: 5000, costLimitMicros: 0,
  description: "Rzeczywisty status przebiegu i jego kroków.",
  input: GetRunStatusInput,
  async execute(input, _ctx, tx) {
    const run = (await tx.user<{ id: string; status: string; summary: string | null }>(`select id, status, summary from public.agent_runs where id = $1`, [input.run_id]))[0];
    if (!run) return { status: "failed", errorCode: "not_found", userMessage: "Nie znaleziono takiego przebiegu." };
    const steps = await tx.user(`select seq, tool_name, status, user_message from public.agent_steps where run_id = $1 order by seq`, [input.run_id]);
    return { status: "succeeded", data: { run, steps }, userMessage: `Status: ${run.status}.` };
  },
});

// ---------------------------------------------------------------------------
// Komunikacja zewnętrzna (R3) i działania na urządzeniu
// ---------------------------------------------------------------------------
const sendEmail = defineTool({
  name: "send_email", version: 1, risk: "R3", effect: "external", scopes: ["email:send"], timeoutMs: 20000, costLimitMicros: 0,
  requiresIntegration: ["gmail", "microsoft"],
  description: "Wysyła e-mail przez podłączone konto. Zawsze wymaga jednorazowej zgody na dokładną treść i odbiorców.",
  input: SendEmailInput,
  preview: (i) => ({ Do: i.to.join(", "), Temat: i.subject, Treść: i.body, Konto: i.account ?? "domyślne" }),
  async execute(input, ctx) {
    if (!ctx.integration) return { status: "unsupported", errorCode: "integration_missing", userMessage: "Brak podłączonej skrzynki pocztowej." };
    const res = await sendEmailViaIntegration(ctx.integration, input, ctx.idempotencyKey);
    if (!res.ok) return { status: "failed", errorCode: res.errorCode, userMessage: res.message };
    return {
      status: "succeeded",
      externalId: res.messageId,
      data: { message_id: res.messageId, mode: ctx.integration.mode },
      userMessage: ctx.integration.mode === "production" ? `Wysłano e-mail do ${input.to.join(", ")} (id: ${res.messageId}).` : `[${ctx.integration.mode.toUpperCase()}] Symulacja wysyłki do ${input.to.join(", ")} — żadna wiadomość nie opuściła systemu.`,
    };
  },
});

const deviceAction = defineTool({
  name: "device_action", version: 1, risk: "R1", effect: "device", scopes: ["device:intent"], timeoutMs: 2000, costLimitMicros: 0,
  description: "Prosi aplikację o otwarcie systemowego ekranu (dialer, SMS, e-mail, mapa, link). Użytkownik kończy działanie sam.",
  input: DeviceActionInput,
  async execute(input) {
    const label = { dial: "ekran połączenia", compose_sms: "ekran nowego SMS", compose_email: "ekran nowej wiadomości e-mail", navigate: "nawigację", open_url: "link" }[input.action];
    return {
      status: "accepted",
      data: { device_action: input },
      userMessage: `Otwieram ${label} na telefonie — ${input.action === "dial" ? "połączenie" : input.action === "open_url" || input.action === "navigate" ? "dalszy krok" : "wysłanie"} zatwierdzasz sam(a) w systemie.`,
    };
  },
});

export const TOOLS: Record<ToolName, ToolDefinition> = {
  create_note: createNote, update_note: updateNote, list_notes: listNotes, delete_note: deleteNote,
  create_task: createTask, update_task: updateTask, search_tasks: searchTasks, delete_task: deleteTask,
  create_reminder: createReminder, update_reminder: updateReminder, cancel_reminder: cancelReminder, list_reminders: listReminders,
  propose_memory: proposeMemory, retrieve_memory: retrieveMemory, delete_memory: deleteMemory,
  get_day_plan: getDayPlan, get_run_status: getRunStatus,
  send_email: sendEmail, device_action: deviceAction,
} as Record<ToolName, ToolDefinition>;

export function getTool(name: string): ToolDefinition | undefined {
  return Object.prototype.hasOwnProperty.call(TOOLS, name) ? TOOLS[name as ToolName] : undefined;
}
