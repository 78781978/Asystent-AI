/**
 * Wysyłka push. Expo Push Service (APNs/FCM) w produkcji; MockPushSender w dev/test (jawnie oznaczony).
 * Push nie gwarantuje dostarczenia o dokładnej sekundzie (spec §9) — zapisujemy tylko przyjęcie przez usługę.
 */
export interface PushMessage { to: string; title: string; body: string; data: Record<string, unknown>; categoryId?: string }
export interface PushTicket { token: string; ok: boolean; id?: string; error?: "DeviceNotRegistered" | "MessageTooBig" | "MessageRateExceeded" | "InvalidCredentials" | "Unknown" }

export interface PushSender {
  readonly name: string;
  send(messages: PushMessage[]): Promise<PushTicket[]>;
}

export class ExpoPushSender implements PushSender {
  readonly name = "expo";
  constructor(private accessToken?: string, private fetchImpl: typeof fetch = fetch) {}
  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    if (!messages.length) return [];
    const res = await this.fetchImpl("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}) },
      body: JSON.stringify(messages.map((m) => ({ to: m.to, title: m.title, body: m.body, data: m.data, sound: "default", categoryId: m.categoryId, priority: "high" }))),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`expo_push_http_${res.status}`);
    const json = (await res.json()) as { data: Array<{ status: "ok" | "error"; id?: string; details?: { error?: PushTicket["error"] } }> };
    return json.data.map((d, i) => ({ token: messages[i]!.to, ok: d.status === "ok", ...(d.id ? { id: d.id } : {}), ...(d.status === "error" ? { error: d.details?.error ?? "Unknown" } : {}) }));
  }
}

export class MockPushSender implements PushSender {
  readonly name = "mock";
  sent: PushMessage[] = [];
  failNext = 0;
  invalidTokens = new Set<string>();
  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error("mock_push_unavailable");
    }
    return messages.map((m) => {
      if (this.invalidTokens.has(m.to)) return { token: m.to, ok: false, error: "DeviceNotRegistered" as const };
      this.sent.push(m);
      return { token: m.to, ok: true, id: `mock-ticket-${this.sent.length}` };
    });
  }
}
