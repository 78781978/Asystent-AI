/**
 * Adaptery integracji. Tryby: mock (dev/test, jawnie oznaczony), sandbox, production.
 * W MVP żadna produkcyjna integracja nie jest zaimplementowana — zwracamy uczciwy błąd zamiast atrapy.
 */
import { createHash } from "node:crypto";

export const KNOWN_PROVIDERS = [
  { provider: "gmail", label: "Gmail", category: "email", stage: "V1" },
  { provider: "microsoft", label: "Microsoft 365 / Outlook", category: "email", stage: "V1" },
  { provider: "google_calendar", label: "Google Calendar", category: "calendar", stage: "V1" },
  { provider: "eventkit", label: "Kalendarz iOS (EventKit)", category: "calendar", stage: "V1" },
  { provider: "slack", label: "Slack", category: "chat", stage: "V1" },
] as const;

export interface IntegrationRef { provider: string; mode: "mock" | "sandbox" | "production"; id: string }

export async function sendEmailViaIntegration(
  integration: IntegrationRef,
  input: { to: string[]; subject: string; body: string },
  idempotencyKey: string,
): Promise<{ ok: true; messageId: string } | { ok: false; errorCode: string; message: string }> {
  if (integration.mode === "mock") {
    // Deterministyczny identyfikator => ponowienie z tym samym kluczem nie tworzy "nowej" wiadomości.
    const id = createHash("sha256").update(`${integration.id}:${idempotencyKey}`).digest("hex").slice(0, 24);
    return { ok: true, messageId: `mock-${id}` };
  }
  return {
    ok: false,
    errorCode: "adapter_not_implemented",
    message: `Integracja ${integration.provider} nie ma jeszcze produkcyjnego adaptera wysyłki (roadmapa V1). Nic nie zostało wysłane.`,
  };
}
