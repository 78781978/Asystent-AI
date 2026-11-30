/**
 * Deterministyczna polityka autoryzacji (spec §6, §25, §43).
 * LLM proponuje plan i argumenty, ale NIE jest źródłem uprawnień — decyzję podejmuje ten kod.
 */
import type { Risk } from "@vero/contracts";

export type ToolEffect = "read" | "write_internal" | "external" | "device";

export interface PolicyInput {
  risk: Risk;
  effect: ToolEffect;
  autonomyLevel: number; // 1..5
  agentsStopped: boolean;
  workspaceRole: "owner" | "admin" | "member" | "viewer" | null;
  /** Wymagana integracja (np. gmail) i jej stan */
  requiresIntegration?: string | null;
  integrationConnected?: boolean;
  /** Czy przedstawiono ważną, niezużytą zgodę dla dokładnie tego payloadu */
  hasValidApproval?: boolean;
}

export type PolicyDecision =
  | { decision: "allow"; reason: string }
  | { decision: "require_approval"; reason: string }
  | { decision: "deny"; reason: PolicyDenyReason; message: string };

export type PolicyDenyReason =
  | "forbidden_action"
  | "agents_stopped"
  | "not_workspace_member"
  | "read_only_role"
  | "autonomy_advisor"
  | "integration_missing";

export function evaluatePolicy(p: PolicyInput): PolicyDecision {
  if (p.risk === "R4") {
    return { decision: "deny", reason: "forbidden_action", message: "To działanie jest niedozwolone w VERO (np. płatności, omijanie zabezpieczeń)." };
  }
  if (p.agentsStopped && p.effect !== "read") {
    return { decision: "deny", reason: "agents_stopped", message: "Agenci są zatrzymani (STOP ALL). Wznów ich w Centrum działań, aby wykonywać nowe działania." };
  }
  if (!p.workspaceRole) {
    return { decision: "deny", reason: "not_workspace_member", message: "Brak dostępu do tej przestrzeni." };
  }
  if (p.effect !== "read" && p.workspaceRole === "viewer") {
    return { decision: "deny", reason: "read_only_role", message: "Masz w tej przestrzeni tylko prawo odczytu." };
  }
  if (p.requiresIntegration && !p.integrationConnected) {
    return { decision: "deny", reason: "integration_missing", message: `Ta funkcja wymaga podłączenia integracji: ${p.requiresIntegration}.` };
  }
  if (p.effect === "read" || p.effect === "device") {
    // Działania na urządzeniu wykonuje użytkownik w systemowym UI — to on zatwierdza ostatecznie.
    return { decision: "allow", reason: p.effect === "read" ? "read_only" : "user_completes_on_device" };
  }
  if (p.autonomyLevel <= 1) {
    return { decision: "deny", reason: "autonomy_advisor", message: "Tryb Doradcy: mogę jedynie zaproponować działanie. Zmień poziom autonomii, aby zapisywać zmiany." };
  }
  // R3: zawsze wymaga jednorazowej zgody związanej z payloadem — niezależnie od poziomu autonomii.
  if (p.risk === "R3") {
    return p.hasValidApproval ? { decision: "allow", reason: "approved_payload" } : { decision: "require_approval", reason: "r3_requires_approval" };
  }
  if (p.risk === "R2") {
    if (p.autonomyLevel >= 3) return { decision: "allow", reason: "executor_scope" };
    return p.hasValidApproval ? { decision: "allow", reason: "approved_payload" } : { decision: "require_approval", reason: "r2_below_executor" };
  }
  // R0/R1 zapis wewnętrzny: dozwolony od poziomu Sekretarz (2).
  return { decision: "allow", reason: "internal_write" };
}
