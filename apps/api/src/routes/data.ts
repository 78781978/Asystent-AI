/**
 * CRUD danych użytkownika z UI (dotyk). Wszystkie zapytania przez tx.user(...) => izolacja egzekwowana RLS.
 * Ręczne edycje użytkownika nie przechodzą przez STOP ALL (to blokada agentów, nie użytkownika).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CreateNoteInput, CreateReminderInput, CreateTaskInput, DueSpec, IsoDateTime, Recurrence, TaskStatus, Uuid, IanaTimezone } from "@vero/contracts";
import type { AppDeps } from "../app.js";
import { badRequest, notFound, conflict } from "../lib/errors.js";
import { audit } from "../services/audit.js";
import { searchMemory } from "../tools/registry.js";

const IdParam = z.object({ id: Uuid });
const Page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), before: IsoDateTime.optional(), q: z.string().trim().max(200).optional() });

export function registerDataRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;

  // ------------------------------------------------------------------ Zadania
  app.get("/v1/tasks", async (req) => {
    const ctx = await deps.ctx(req);
    const q = Page.extend({ status: z.string().optional(), view: z.enum(["all", "today", "week", "backlog", "overdue"]).default("all") }).parse(req.query);
    const statuses = q.status ? q.status.split(",").map((s) => TaskStatus.parse(s)) : null;
    const tasks = await db.tx(ctx.userId, (t) =>
      t.user(
        `select id, title, description, status, priority, due_at, due_timezone, due_all_day, tags, context, recurrence_rule, project_id, parent_task_id, completed_at, version, created_at, updated_at
           from public.tasks
          where workspace_id = $1 and deleted_at is null
            and ($2::text[] is null or status = any($2))
            and ($3::text is null or fts @@ plainto_tsquery('simple', $3) or title ilike '%' || $3 || '%')
            and ($4::timestamptz is null or created_at < $4)
            and case $5
                  when 'today' then due_at < (date_trunc('day', now() at time zone $6) + interval '1 day') at time zone $6 and status in ('todo','in_progress')
                  when 'week' then due_at < (date_trunc('day', now() at time zone $6) + interval '7 day') at time zone $6 and status in ('todo','in_progress')
                  when 'backlog' then due_at is null and status in ('todo','in_progress')
                  when 'overdue' then due_at < now() and status in ('todo','in_progress')
                  else true end
          order by (status in ('done','cancelled')), (due_at is null), due_at, priority, created_at desc
          limit $7`,
        [ctx.workspaceId, statuses, q.q || null, q.before ?? null, q.view, ctx.timezone, q.limit],
      ),
    );
    return { tasks };
  });

  app.post("/v1/tasks", async (req, reply) => {
    const ctx = await deps.ctx(req);
    const input = CreateTaskInput.parse(req.body);
    const task = await db.tx(ctx.userId, async (t) => {
      const row = (await t.user<{ id: string }>(
        `insert into public.tasks (workspace_id, user_id, title, description, priority, due_at, due_timezone, due_all_day, estimate_minutes, tags, context, recurrence_rule, project_id, parent_task_id, client_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         on conflict (user_id, client_id) where client_id is not null do update set updated_at = public.tasks.updated_at
         returning *`,
        [ctx.workspaceId, ctx.userId, input.title, input.description ?? null, input.priority, input.due?.at ?? null, input.due?.timezone ?? null, input.due?.all_day ?? false, input.estimate_minutes ?? null, input.tags, input.context, input.recurrence ?? null, input.project_id ?? null, input.parent_task_id ?? null, input.client_id ?? null],
      ))[0]!;
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "task.create", targetType: "task", targetId: row.id, correlationId: ctx.correlationId });
      return row;
    });
    return reply.status(201).send({ task });
  });

  app.get("/v1/tasks/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    return db.tx(ctx.userId, async (t) => {
      const task = (await t.user(`select * from public.tasks where id = $1 and deleted_at is null`, [id]))[0];
      if (!task) throw notFound("Zadanie");
      const subtasks = await t.user(`select id, title, status from public.tasks where parent_task_id = $1 and deleted_at is null order by created_at`, [id]);
      const reminders = await t.user(`select id, title, remind_at, status from public.reminders where task_id = $1 order by remind_at`, [id]);
      return { task, subtasks, reminders };
    });
  });

  const TaskPatch = z.object({
    title: z.string().trim().min(1).max(500).optional(),
    description: z.string().max(10_000).nullable().optional(),
    status: TaskStatus.optional(),
    priority: z.number().int().min(1).max(4).optional(),
    due: DueSpec.nullable().optional(),
    tags: z.array(z.string().max(40)).max(20).optional(),
    recurrence: Recurrence.nullable().optional(),
    expected_version: z.number().int().positive().optional(),
  }).strict();

  app.patch("/v1/tasks/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const p = TaskPatch.parse(req.body);
    return db.tx(ctx.userId, async (t) => {
      const current = (await t.user<{ version: number }>(`select version from public.tasks where id = $1 and deleted_at is null for update`, [id]))[0];
      if (!current) throw notFound("Zadanie");
      if (p.expected_version && p.expected_version !== current.version) throw conflict("version_conflict", "Zadanie zostało zmienione na innym urządzeniu. Odśwież i spróbuj ponownie.");
      const task = (await t.user(
        `update public.tasks set
            title = coalesce($2, title),
            description = case when $3 then $4 else description end,
            status = coalesce($5, status),
            completed_at = case when $5 = 'done' then now() when $5 is not null then null else completed_at end,
            priority = coalesce($6, priority),
            due_at = case when $7 then $8::timestamptz else due_at end,
            due_timezone = case when $7 then $9 else due_timezone end,
            due_all_day = case when $7 then coalesce($10, false) else due_all_day end,
            tags = coalesce($11, tags),
            recurrence_rule = case when $12 then $13 else recurrence_rule end,
            version = version + 1
          where id = $1 returning *`,
        [id, p.title ?? null, p.description !== undefined, p.description ?? null, p.status ?? null, p.priority ?? null,
          p.due !== undefined, p.due?.at ?? null, p.due?.timezone ?? null, p.due?.all_day ?? null, p.tags ?? null, p.recurrence !== undefined, p.recurrence ?? null],
      ))[0];
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "task.update", targetType: "task", targetId: id, correlationId: ctx.correlationId });
      return { task };
    });
  });

  app.delete("/v1/tasks/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    return db.tx(ctx.userId, async (t) => {
      const r = await t.user(`update public.tasks set deleted_at = now() where id = $1 and deleted_at is null returning id`, [id]);
      if (!r[0]) throw notFound("Zadanie");
      await t.user(`update public.reminders set status = 'cancelled' where task_id = $1 and status = 'active'`, [id]);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "task.delete", targetType: "task", targetId: id, correlationId: ctx.correlationId });
      return { deleted: true };
    });
  });

  // ------------------------------------------------------------------ Notatki
  app.get("/v1/notes", async (req) => {
    const ctx = await deps.ctx(req);
    const q = Page.extend({ ideas: z.enum(["true", "false"]).optional() }).parse(req.query);
    const notes = await db.tx(ctx.userId, (t) =>
      t.user(
        `select id, title, left(body, 400) as excerpt, tags, pinned, is_idea, mode, version, created_at, updated_at from public.notes
          where workspace_id = $1 and deleted_at is null
            and ($2::text is null or fts @@ plainto_tsquery('simple', $2) or title ilike '%' || $2 || '%')
            and ($3::timestamptz is null or updated_at < $3)
            and ($4::boolean is null or is_idea = $4)
          order by pinned desc, updated_at desc limit $5`,
        [ctx.workspaceId, q.q || null, q.before ?? null, q.ideas === undefined ? null : q.ideas === "true", q.limit],
      ),
    );
    return { notes };
  });

  app.post("/v1/notes", async (req, reply) => {
    const ctx = await deps.ctx(req);
    const input = CreateNoteInput.parse(req.body);
    const note = await db.tx(ctx.userId, async (t) => {
      const row = (await t.user<{ id: string }>(
        `insert into public.notes (workspace_id, user_id, title, body, source_text, mode, tags, is_idea, pinned, project_id, client_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         on conflict (user_id, client_id) where client_id is not null do update set updated_at = public.notes.updated_at
         returning *`,
        [ctx.workspaceId, ctx.userId, input.title || input.body.split("\n")[0]!.slice(0, 120), input.body, input.source_text ?? null, input.mode, input.tags, input.is_idea, input.pinned, input.project_id ?? null, input.client_id ?? null],
      ))[0]!;
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "note.create", targetType: "note", targetId: row.id, correlationId: ctx.correlationId });
      return row;
    });
    return reply.status(201).send({ note });
  });

  app.get("/v1/notes/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const note = await db.tx(ctx.userId, (t) => t.user(`select * from public.notes where id = $1 and deleted_at is null`, [id]));
    if (!note[0]) throw notFound("Notatka");
    return { note: note[0] };
  });

  app.get("/v1/notes/:id/versions", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const versions = await db.tx(ctx.userId, (t) => t.user(`select version, title, body, created_at from public.note_versions where note_id = $1 order by version desc`, [id]));
    return { versions };
  });

  app.get("/v1/notes/:id/export", async (req, reply) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const { format } = z.object({ format: z.enum(["md", "txt"]).default("md") }).parse(req.query);
    const n = (await db.tx(ctx.userId, (t) => t.user<{ title: string; body: string; tags: string[]; updated_at: Date }>(`select title, body, tags, updated_at from public.notes where id = $1 and deleted_at is null`, [id])))[0];
    if (!n) throw notFound("Notatka");
    const text = format === "md"
      ? `# ${n.title}\n\n${n.body}\n\n---\n${n.tags.length ? `Tagi: ${n.tags.map((t) => `#${t}`).join(" ")}\n` : ""}Ostatnia zmiana: ${new Date(n.updated_at).toISOString()}\n`
      : `${n.title}\n\n${n.body}\n`;
    const safeName = n.title.replace(/[^\p{L}\p{N}\- ]/gu, "").trim().slice(0, 60) || "notatka";
    return reply
      .header("content-type", format === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8")
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}.${format}`)
      .send(text);
  });

  const NotePatch = z.object({
    title: z.string().trim().max(300).optional(),
    body: z.string().max(100_000).optional(),
    tags: z.array(z.string().max(40)).max(20).optional(),
    pinned: z.boolean().optional(),
    is_idea: z.boolean().optional(),
    checklist: z.array(z.object({ text: z.string().max(500), done: z.boolean() })).max(200).optional(),
    expected_version: z.number().int().positive().optional(),
  }).strict();

  app.patch("/v1/notes/:id", async (req, reply) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const p = NotePatch.parse(req.body);
    return db.tx(ctx.userId, async (t) => {
      const cur = (await t.user<{ version: number; title: string; body: string }>(`select version, title, body from public.notes where id = $1 and deleted_at is null for update`, [id]))[0];
      if (!cur) throw notFound("Notatka");
      if (p.expected_version && p.expected_version !== cur.version) {
        // Konflikt offline: zachowujemy obie wersje — serwerowa zostaje, przychodząca trafia jako nowa notatka-konflikt.
        const copy = (await t.user<{ id: string }>(
          `insert into public.notes (workspace_id, user_id, title, body, tags) values ($1,$2,$3,$4,$5) returning id`,
          [ctx.workspaceId, ctx.userId, `${p.title ?? cur.title} (konflikt)`, p.body ?? cur.body, ["konflikt"]],
        ))[0]!;
        // Zwracamy 409 bez rzucania wyjątku, aby kopia konfliktu została zatwierdzona w transakcji.
        reply.status(409);
        return { error: { code: "version_conflict", message: "Notatka została zmieniona na innym urządzeniu. Twoja wersja została zapisana jako osobna notatka." }, conflict_note_id: copy.id };
      }
      const note = (await t.user(
        `update public.notes set title = coalesce($2, title), body = coalesce($3, body), tags = coalesce($4, tags), pinned = coalesce($5, pinned),
                is_idea = coalesce($6, is_idea), checklist = coalesce($7, checklist) where id = $1 returning *`,
        [id, p.title ?? null, p.body ?? null, p.tags ?? null, p.pinned ?? null, p.is_idea ?? null, p.checklist ? JSON.stringify(p.checklist) : null],
      ))[0];
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "note.update", targetType: "note", targetId: id, correlationId: ctx.correlationId });
      return { note };
    });
  });

  app.delete("/v1/notes/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    return db.tx(ctx.userId, async (t) => {
      const r = await t.user(`update public.notes set deleted_at = now() where id = $1 and deleted_at is null returning id`, [id]);
      if (!r[0]) throw notFound("Notatka");
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "note.delete", targetType: "note", targetId: id, correlationId: ctx.correlationId });
      return { deleted: true };
    });
  });

  // ------------------------------------------------------------------ Przypomnienia
  app.get("/v1/reminders", async (req) => {
    const ctx = await deps.ctx(req);
    const q = Page.extend({ status: z.enum(["active", "done", "cancelled"]).optional() }).parse(req.query);
    const reminders = await db.tx(ctx.userId, (t) =>
      t.user(
        `select r.id, r.title, r.body, r.kind, r.remind_at, r.timezone, r.recurrence_rule, r.status, r.task_id, r.sensitive, r.created_at,
                (select status from public.reminder_occurrences o where o.reminder_id = r.id order by scheduled_for desc limit 1) as last_delivery_status
           from public.reminders r where r.workspace_id = $1 and ($2::text is null or r.status = $2) and ($3::text is null or r.title ilike '%' || $3 || '%')
          order by r.status <> 'active', r.remind_at limit $4`,
        [ctx.workspaceId, q.status ?? null, q.q || null, q.limit],
      ),
    );
    return { reminders };
  });

  app.post("/v1/reminders", async (req, reply) => {
    const ctx = await deps.ctx(req);
    const input = CreateReminderInput.parse(req.body);
    if (new Date(input.remind_at) <= deps.now()) throw badRequest("Termin przypomnienia już minął.");
    const reminder = await db.tx(ctx.userId, async (t) => {
      const row = (await t.user<{ id: string }>(
        `insert into public.reminders (workspace_id, user_id, title, body, remind_at, timezone, kind, recurrence_rule, task_id, sensitive, client_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         on conflict (user_id, client_id) where client_id is not null do update set updated_at = public.reminders.updated_at
         returning *`,
        [ctx.workspaceId, ctx.userId, input.title, input.body ?? null, input.remind_at, input.timezone, input.kind, input.recurrence ?? null, input.task_id ?? null, input.sensitive, input.client_id ?? null],
      ))[0]!;
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "reminder.create", targetType: "reminder", targetId: row.id, correlationId: ctx.correlationId });
      return row;
    });
    return reply.status(201).send({ reminder });
  });

  const ReminderPatch = z.object({
    title: z.string().trim().min(1).max(300).optional(),
    remind_at: IsoDateTime.optional(),
    timezone: IanaTimezone.optional(),
    status: z.enum(["active", "done", "cancelled"]).optional(),
    /** Akcje z powiadomienia: przełóż o N minut / na jutro */
    snooze_minutes: z.number().int().min(1).max(60 * 24 * 14).optional(),
    snooze_tomorrow: z.boolean().optional(),
  }).strict();

  app.patch("/v1/reminders/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const p = ReminderPatch.parse(req.body);
    const now = deps.now();
    return db.tx(ctx.userId, async (t) => {
      const cur = (await t.user<{ remind_at: Date; timezone: string }>(`select remind_at, timezone from public.reminders where id = $1 for update`, [id]))[0];
      if (!cur) throw notFound("Przypomnienie");
      let remindAt = p.remind_at ?? null;
      if (p.snooze_minutes) remindAt = new Date(now.getTime() + p.snooze_minutes * 60_000).toISOString();
      if (p.snooze_tomorrow) remindAt = new Date(Math.max(now.getTime(), new Date(cur.remind_at).getTime()) + 86_400_000).toISOString();
      if (remindAt && new Date(remindAt) <= now) throw badRequest("Nowy termin już minął.");
      const status = p.status ?? (remindAt ? "active" : null);
      const reminder = (await t.user(
        `update public.reminders set title = coalesce($2, title), remind_at = coalesce($3, remind_at), timezone = coalesce($4, timezone), status = coalesce($5, status) where id = $1 returning *`,
        [id, p.title ?? null, remindAt, p.timezone ?? null, status],
      ))[0];
      if (p.status === "done") await t.user(`update public.reminder_occurrences set status = 'acked', acked_at = now() where reminder_id = $1 and status in ('sent','no_device')`, [id]);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "reminder.update", targetType: "reminder", targetId: id, correlationId: ctx.correlationId, metadata: { status: status ?? undefined } });
      return { reminder };
    });
  });

  app.delete("/v1/reminders/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    return db.tx(ctx.userId, async (t) => {
      // Najpierw anuluj (trigger czyści wystąpienia i kolejkę), potem usuń.
      const r = await t.user(`update public.reminders set status = 'cancelled' where id = $1 returning id`, [id]);
      if (!r[0]) throw notFound("Przypomnienie");
      await t.user(`delete from public.reminders where id = $1`, [id]);
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "reminder.delete", targetType: "reminder", targetId: id, correlationId: ctx.correlationId });
      return { deleted: true };
    });
  });

  // ------------------------------------------------------------------ Pamięć
  app.get("/v1/memory", async (req) => {
    const ctx = await deps.ctx(req);
    const q = Page.extend({ status: z.enum(["proposed", "confirmed", "archived"]).optional(), category: z.string().max(60).optional() }).parse(req.query);
    if (q.q) {
      const items = await db.tx(ctx.userId, (t) => searchMemory(t, { workspaceId: ctx.workspaceId, now: deps.now() }, q.q!, q.limit, true));
      return { items };
    }
    const items = await db.tx(ctx.userId, (t) =>
      t.user(
        `select id, layer, category, content, source_type, source_conversation_id, confidence, status, visibility, sensitive, expires_at, supersedes_id, version, created_at, updated_at
           from public.memory_items where workspace_id = $1 and status <> 'deleted' and ($2::text is null or status = $2) and ($3::text is null or category = $3)
            and ($4::timestamptz is null or updated_at < $4)
          order by status = 'proposed' desc, updated_at desc limit $5`,
        [ctx.workspaceId, q.status ?? null, q.category ?? null, q.before ?? null, q.limit],
      ),
    );
    return { items };
  });

  app.post("/v1/memory", async (req, reply) => {
    const ctx = await deps.ctx(req);
    const b = z.object({ content: z.string().trim().min(1).max(4000), category: z.string().trim().min(1).max(60).default("general"), layer: z.enum(["fact", "preference", "project", "procedure"]).default("fact"), expires_at: IsoDateTime.optional() }).strict().parse(req.body);
    const item = await db.tx(ctx.userId, async (t) => {
      const row = (await t.user<{ id: string }>(
        `insert into public.memory_items (workspace_id, user_id, layer, category, content, source_type, status, confidence, expires_at) values ($1,$2,$3,$4,$5,'user_explicit','confirmed',1,$6) returning *`,
        [ctx.workspaceId, ctx.userId, b.layer, b.category, b.content, b.expires_at ?? null],
      ))[0]!;
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "memory.create", targetType: "memory", targetId: row.id, correlationId: ctx.correlationId });
      return row;
    });
    return reply.status(201).send({ item });
  });

  app.patch("/v1/memory/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const b = z.object({ content: z.string().trim().min(1).max(4000).optional(), category: z.string().trim().min(1).max(60).optional(), status: z.enum(["confirmed", "archived"]).optional() }).strict().parse(req.body);
    return db.tx(ctx.userId, async (t) => {
      const item = (await t.user<{ id: string; supersedes_id: string | null; status: string }>(
        `update public.memory_items set content = coalesce($2, content), category = coalesce($3, category), status = coalesce($4, status),
                version = version + 1, source_type = case when $2 is not null then 'user_explicit' else source_type end
          where id = $1 and status <> 'deleted' returning *`,
        [id, b.content ?? null, b.category ?? null, b.status ?? null],
      ))[0];
      if (!item) throw notFound("Wpis pamięci");
      // Potwierdzenie aktualizacji sprzecznego faktu archiwizuje poprzednią wersję.
      if (b.status === "confirmed" && item.supersedes_id) {
        await t.user(`update public.memory_items set status = 'archived' where id = $1 and status = 'confirmed'`, [item.supersedes_id]);
      }
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "memory.update", targetType: "memory", targetId: id, correlationId: ctx.correlationId, metadata: { status: b.status } });
      return { item };
    });
  });

  app.delete("/v1/memory/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    return db.tx(ctx.userId, async (t) => {
      const r = await t.user(`update public.memory_items set status = 'deleted' where id = $1 and status <> 'deleted' returning id`, [id]);
      if (!r[0]) throw notFound("Wpis pamięci");
      await audit(t, { userId: ctx.userId, workspaceId: ctx.workspaceId, actor: "user", action: "memory.delete", targetType: "memory", targetId: id, correlationId: ctx.correlationId });
      return { deleted: true, note: "Treść usunięto z bazy i indeksów wyszukiwania. Kopie zapasowe wygasają zgodnie z polityką retencji (docs/PRIVACY.md)." };
    });
  });

  app.get("/v1/memory/export", async (req) => {
    const ctx = await deps.ctx(req);
    const items = await db.tx(ctx.userId, (t) => t.user(`select layer, category, content, status, source_type, created_at, updated_at from public.memory_items where workspace_id = $1 and status in ('confirmed','proposed','archived') order by created_at`, [ctx.workspaceId]));
    return { exported_at: deps.now().toISOString(), items };
  });

  // ------------------------------------------------------------------ Rozmowy
  app.get("/v1/conversations", async (req) => {
    const ctx = await deps.ctx(req);
    const q = Page.parse(req.query);
    const conversations = await db.tx(ctx.userId, (t) =>
      t.user(
        `select c.id, c.title, c.channel, c.memory_mode, c.created_at, c.updated_at,
                (select content from public.messages m where m.conversation_id = c.id order by created_at desc limit 1) as last_message
           from public.conversations c where c.workspace_id = $1 and ($2::timestamptz is null or c.updated_at < $2)
          order by c.updated_at desc limit $3`,
        [ctx.workspaceId, q.before ?? null, q.limit],
      ),
    );
    return { conversations };
  });

  app.get("/v1/conversations/:id/messages", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const messages = await db.tx(ctx.userId, (t) => t.user(`select id, role, content, run_id, created_at from public.messages where conversation_id = $1 order by created_at limit 500`, [id]));
    return { messages };
  });

  app.delete("/v1/conversations/:id", async (req) => {
    const ctx = await deps.ctx(req);
    const { id } = IdParam.parse(req.params);
    const r = await db.tx(ctx.userId, (t) => t.user(`delete from public.conversations where id = $1 returning id`, [id]));
    if (!r[0]) throw notFound("Rozmowa");
    return { deleted: true };
  });
}
