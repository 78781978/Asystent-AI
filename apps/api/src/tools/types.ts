import type { z } from "zod";
import type { Risk, ToolStatus } from "@vero/contracts";
import type { ToolEffect } from "@vero/domain";
import type { Tx } from "../db.js";
import type { RequestContext } from "../auth.js";

export interface ToolContext extends RequestContext {
  runId: string;
  stepId: string;
  idempotencyKey: string;
  /** Tryb rozmowy bez pamięci (spec §5) */
  noMemory: boolean;
  now: Date;
  /** Preferencje odczytane z bazy przed wykonaniem */
  prefs: { memoryEnabled: boolean; memoryDisabledCategories: string[]; morningTime: string | null };
  integration?: { provider: string; mode: "mock" | "sandbox" | "production"; id: string } | null;
}

export interface ToolExecOutcome<T = unknown> {
  status: Extract<ToolStatus, "succeeded" | "failed" | "accepted" | "unsupported">;
  data?: T;
  externalId?: string;
  errorCode?: string;
  userMessage: string;
}

export interface ToolDefinition<S extends z.ZodType = z.ZodType> {
  name: string;
  version: number;
  description: string;
  risk: Risk;
  effect: ToolEffect;
  /** Wymagany scope (OAuth lub wewnętrzny) — dokumentacyjnie i do przyszłej delegacji */
  scopes: string[];
  timeoutMs: number;
  /** Integracja wymagana do wykonania (np. "gmail"). */
  requiresIntegration?: string[];
  /** Limit kosztu (mikro-USD) na wywołanie — egzekwowany przez executor przy kosztownych narzędziach */
  costLimitMicros: number;
  input: S;
  /** Czytelny podgląd dla ApprovalSheet (bez danych spoza payloadu). */
  preview?: (input: z.infer<S>) => Record<string, unknown>;
  execute: (input: z.infer<S>, ctx: ToolContext, tx: Tx) => Promise<ToolExecOutcome>;
}

export function defineTool<S extends z.ZodType>(def: ToolDefinition<S>): ToolDefinition<S> {
  return def;
}
