import type { Tx } from "../db.js";

export async function audit(
  tx: Tx,
  e: { userId: string | null; workspaceId?: string | null; actor: "user" | "assistant" | "system" | "worker"; action: string; targetType?: string; targetId?: string | null; runId?: string | null; correlationId?: string; metadata?: Record<string, unknown> },
): Promise<void> {
  // Metadane audytu nie zawierają treści wiadomości/transkrypcji — tylko identyfikatory i statusy.
  await tx.sys(
    `insert into public.audit_events (user_id, workspace_id, actor, action, target_type, target_id, run_id, correlation_id, metadata)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [e.userId, e.workspaceId ?? null, e.actor, e.action, e.targetType ?? null, e.targetId ?? null, e.runId ?? null, e.correlationId ?? null, e.metadata ?? {}],
  );
}
