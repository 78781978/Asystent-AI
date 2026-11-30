import pg from "pg";

/**
 * Dostęp do bazy:
 *  - tx.user(...)  — zapytanie jako rola `authenticated` z claims użytkownika => RLS egzekwowane przez Postgres;
 *  - tx.sys(...)   — zapytanie jako rola połączenia (backend) — WYŁĄCZNIE dla tabel systemowych
 *                     (przebiegi, zgody, audyt, kolejka), zawsze z jawnym filtrem user_id z zaufanego kontekstu.
 * Oba tryby działają w jednej transakcji (atomowy zapis danych + audytu + outboxu).
 */
export type Row = Record<string, unknown>;

export class Tx {
  private mode: "sys" | "user" = "sys";
  constructor(private client: pg.PoolClient, private userId: string | null) {}

  async user<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (!this.userId) throw new Error("Brak kontekstu użytkownika dla zapytania RLS");
    if (this.mode !== "user") {
      await this.client.query("set local role authenticated");
      this.mode = "user";
    }
    return (await this.client.query(sql, params)).rows as T[];
  }

  async sys<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (this.mode !== "sys") {
      await this.client.query("reset role");
      this.mode = "sys";
    }
    return (await this.client.query(sql, params)).rows as T[];
  }

  async savepoint<T>(name: string, fn: () => Promise<T>): Promise<T> {
    await this.client.query(`savepoint ${name}`);
    try {
      const r = await fn();
      await this.client.query(`release savepoint ${name}`);
      return r;
    } catch (e) {
      await this.client.query(`rollback to savepoint ${name}`);
      // po rollback to savepoint rola wraca do stanu z chwili savepointu — wymuś ponowne ustawienie
      this.mode = "unknown" as "sys";
      throw e;
    }
  }
}

export class Db {
  readonly pool: pg.Pool;
  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
  }

  async tx<T>(userId: string | null, fn: (t: Tx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      if (userId) {
        await client.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({ sub: userId, role: "authenticated" }),
        ]);
      }
      const result = await fn(new Tx(client, userId));
      await client.query("commit");
      return result;
    } catch (e) {
      await client.query("rollback").catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
