/**
 * Offline outbox (spec §48): lokalne UUID (client_id), deduplikacja po stronie serwera, brak cichego replay ryzykownych operacji.
 * Kolejkujemy WYŁĄCZNIE wewnętrzne zapisy (notatki, zadania). Polecenia do AI i działania zewnętrzne nie są kolejkowane.
 */
import * as SQLite from "expo-sqlite";
import { api, ApiError, newId } from "./api";

type Kind = "note" | "task";
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function db(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = SQLite.openDatabaseAsync("vero-outbox.db").then(async (d) => {
      await d.execAsync(`create table if not exists outbox (
        client_id text primary key, kind text not null, payload text not null, created_at text not null,
        attempts integer not null default 0, last_error text, status text not null default 'pending')`);
      return d;
    });
  }
  return dbPromise;
}

export interface OutboxItem { client_id: string; kind: Kind; payload: Record<string, unknown>; status: string; last_error: string | null; created_at: string }

export async function enqueue(kind: Kind, payload: Record<string, unknown>): Promise<string> {
  const clientId = newId();
  const d = await db();
  await d.runAsync(`insert into outbox (client_id, kind, payload, created_at) values (?,?,?,?)`, clientId, kind, JSON.stringify({ ...payload, client_id: clientId }), new Date().toISOString());
  return clientId;
}

export async function pending(): Promise<OutboxItem[]> {
  const d = await db();
  const rows = await d.getAllAsync<{ client_id: string; kind: Kind; payload: string; status: string; last_error: string | null; created_at: string }>(`select * from outbox order by created_at`);
  return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) as Record<string, unknown> }));
}

/** Wysyła zaległe zapisy; serwer deduplikuje po (user_id, client_id), więc ponowienie jest bezpieczne. */
export async function flush(): Promise<{ sent: number; failed: number }> {
  const d = await db();
  let sent = 0;
  let failed = 0;
  for (const item of await pending()) {
    if (item.status === "failed") continue;
    try {
      await api(item.kind === "note" ? "/v1/notes" : "/v1/tasks", { method: "POST", body: item.payload });
      await d.runAsync(`delete from outbox where client_id = ?`, item.client_id);
      sent += 1;
    } catch (e) {
      if (e instanceof ApiError && e.code === "offline") break;
      const permanent = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429;
      await d.runAsync(`update outbox set attempts = attempts + 1, last_error = ?, status = ? where client_id = ?`, (e as Error).message, permanent ? "failed" : "pending", item.client_id);
      failed += 1;
    }
  }
  return { sent, failed };
}

/** Wylogowanie: usuń lokalne dane użytkownika z urządzenia. */
export async function clearOutbox(): Promise<void> {
  const d = await db();
  await d.runAsync(`delete from outbox`);
}
