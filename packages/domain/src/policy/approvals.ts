import { createHash } from "node:crypto";

/** Kanoniczny JSON: posortowane klucze, bez undefined — stabilny hash payloadu. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * Hash wiążący zgodę z dokładną operacją: narzędzie, wersja, użytkownik, workspace i pełny payload.
 * Każda zmiana treści/odbiorcy => inny hash => zgoda nie pasuje.
 */
export function approvalPayloadHash(args: { tool: string; version: number; userId: string; workspaceId: string; input: unknown }): string {
  return createHash("sha256").update(canonicalJson(args)).digest("hex");
}

export function requestHash(tool: string, input: unknown): string {
  return createHash("sha256").update(canonicalJson({ tool, input })).digest("hex");
}

export const APPROVAL_TTL_MS = 15 * 60 * 1000;
