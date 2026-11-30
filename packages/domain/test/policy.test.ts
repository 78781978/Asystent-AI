import { describe, expect, it } from "vitest";
import { evaluatePolicy, approvalPayloadHash, canonicalJson, classifyMemorySensitivity, rankMemories, looksLikeContradiction, buildMemoryContext } from "../src/index.js";

const base = { autonomyLevel: 2, agentsStopped: false, workspaceRole: "owner" as const };

describe("evaluatePolicy", () => {
  it("R4 zawsze odrzucone", () => {
    expect(evaluatePolicy({ ...base, risk: "R4", effect: "external", autonomyLevel: 5 })).toMatchObject({ decision: "deny", reason: "forbidden_action" });
  });
  it("STOP ALL blokuje zapisy, ale nie odczyty", () => {
    expect(evaluatePolicy({ ...base, risk: "R1", effect: "write_internal", agentsStopped: true })).toMatchObject({ decision: "deny", reason: "agents_stopped" });
    expect(evaluatePolicy({ ...base, risk: "R1", effect: "read", agentsStopped: true }).decision).toBe("allow");
  });
  it("brak członkostwa / viewer", () => {
    expect(evaluatePolicy({ ...base, risk: "R1", effect: "read", workspaceRole: null })).toMatchObject({ reason: "not_workspace_member" });
    expect(evaluatePolicy({ ...base, risk: "R1", effect: "write_internal", workspaceRole: "viewer" })).toMatchObject({ reason: "read_only_role" });
  });
  it("Doradca (1) nie zapisuje", () => {
    expect(evaluatePolicy({ ...base, risk: "R1", effect: "write_internal", autonomyLevel: 1 })).toMatchObject({ reason: "autonomy_advisor" });
  });
  it("Sekretarz (2): zapis wewnętrzny OK, R2 wymaga zgody", () => {
    expect(evaluatePolicy({ ...base, risk: "R1", effect: "write_internal" }).decision).toBe("allow");
    expect(evaluatePolicy({ ...base, risk: "R2", effect: "external" }).decision).toBe("require_approval");
    expect(evaluatePolicy({ ...base, risk: "R2", effect: "external", autonomyLevel: 3 }).decision).toBe("allow");
  });
  it("R3 wymaga zgody na każdym poziomie autonomii; brak integracji = deny", () => {
    for (const lvl of [2, 3, 4, 5]) {
      expect(evaluatePolicy({ ...base, risk: "R3", effect: "external", autonomyLevel: lvl, requiresIntegration: "gmail", integrationConnected: true }).decision).toBe("require_approval");
    }
    expect(evaluatePolicy({ ...base, risk: "R3", effect: "external", requiresIntegration: "gmail", integrationConnected: true, hasValidApproval: true }).decision).toBe("allow");
    expect(evaluatePolicy({ ...base, risk: "R3", effect: "external", requiresIntegration: "gmail", integrationConnected: false })).toMatchObject({ reason: "integration_missing" });
  });
});

describe("approvalPayloadHash", () => {
  const args = { tool: "send_email", version: 1, userId: "u", workspaceId: "w", input: { to: ["a@b.pl"], subject: "x", body: "y" } };
  it("stabilny niezależnie od kolejności kluczy", () => {
    expect(approvalPayloadHash(args)).toBe(approvalPayloadHash({ ...args, input: { body: "y", subject: "x", to: ["a@b.pl"] } }));
  });
  it("zmiana odbiorcy/treści/workspace zmienia hash", () => {
    const h = approvalPayloadHash(args);
    expect(approvalPayloadHash({ ...args, input: { ...args.input, to: ["c@d.pl"] } })).not.toBe(h);
    expect(approvalPayloadHash({ ...args, input: { ...args.input, body: "z" } })).not.toBe(h);
    expect(approvalPayloadHash({ ...args, workspaceId: "w2" })).not.toBe(h);
  });
  it("canonicalJson pomija undefined", () => {
    expect(canonicalJson({ b: 1, a: undefined, c: [{ y: 1, x: 2 }] })).toBe('{"b":1,"c":[{"x":2,"y":1}]}');
  });
});

describe("pamięć", () => {
  it("sekrety są odrzucane, dane wrażliwe oznaczane", () => {
    expect(classifyMemorySensitivity("Moje hasło do banku to abc123").kind).toBe("forbidden_secret");
    expect(classifyMemorySensitivity("PIN do karty 1234").kind).toBe("forbidden_secret");
    expect(classifyMemorySensitivity("Biorę leki na ciśnienie")).toMatchObject({ kind: "sensitive", category: "zdrowie" });
    expect(classifyMemorySensitivity("Wolę krótkie odpowiedzi").kind).toBe("ok");
  });
  it("ranking pomija usunięte i archiwalne, preferuje trafne i świeże", () => {
    const now = new Date("2026-11-30T00:00:00Z");
    const ranked = rankMemories([
      { id: "a", textScore: 0.9, updatedAt: new Date("2026-11-29"), confidence: 1, status: "confirmed" },
      { id: "b", textScore: 0.9, updatedAt: new Date("2024-01-01"), confidence: 1, status: "confirmed" },
      { id: "c", textScore: 1, updatedAt: new Date("2026-11-29"), confidence: 1, status: "deleted" },
      { id: "d", textScore: 1, updatedAt: new Date("2026-11-29"), confidence: 1, status: "archived" },
    ], now, 10);
    expect(ranked.map((r) => r.id)).toEqual(["a", "b"]);
  });
  it("wykrywa sprzeczne preferencje", () => {
    expect(looksLikeContradiction("Wolę krótkie odpowiedzi", "Wolę długie odpowiedzi")).toBe(true);
    expect(looksLikeContradiction("Wolę krótkie odpowiedzi", "Mieszkam w Gdańsku")).toBe(false);
  });
  it("kontekst pamięci ma limit znaków", () => {
    const ctx = buildMemoryContext(Array.from({ length: 100 }, (_, i) => ({ content: `fakt numer ${i} `.repeat(5) })), 300);
    expect(ctx.length).toBeLessThanOrEqual(300);
  });
});
