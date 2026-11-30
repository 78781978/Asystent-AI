import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload } from "jose";
import type { FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import type { AppConfig } from "./config.js";
import type { Db } from "./db.js";
import { AppError } from "./lib/errors.js";
import { isValidIanaTimezone } from "@vero/contracts";

export interface RequestContext {
  userId: string;
  workspaceId: string;
  workspaceRole: "owner" | "admin" | "member" | "viewer";
  timezone: string;
  correlationId: string;
  deviceId?: string;
}

export class Authenticator {
  private jwks?: ReturnType<typeof createRemoteJWKSet>;
  private secret?: Uint8Array;

  constructor(private config: AppConfig, private db: Db) {
    if (config.SUPABASE_JWT_SECRET) this.secret = new TextEncoder().encode(config.SUPABASE_JWT_SECRET);
    if (config.SUPABASE_URL) this.jwks = createRemoteJWKSet(new URL(`${config.SUPABASE_URL}/auth/v1/.well-known/jwks.json`));
  }

  async verify(token: string): Promise<JWTPayload> {
    const errors: unknown[] = [];
    if (this.secret) {
      try {
        return (await jwtVerify(token, this.secret, { audience: "authenticated", algorithms: ["HS256"] })).payload;
      } catch (e) { errors.push(e); }
    }
    if (this.jwks) {
      try {
        return (await jwtVerify(token, this.jwks, { audience: "authenticated" })).payload;
      } catch (e) { errors.push(e); }
    }
    throw new AppError("unauthorized", 401, "Sesja wygasła lub jest nieprawidłowa. Zaloguj się ponownie.");
  }

  /** Buduje zaufany kontekst: użytkownik z JWT, workspace z nagłówka — zweryfikowany członkostwem. */
  async context(req: FastifyRequest): Promise<RequestContext> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) throw new AppError("unauthorized", 401, "Brak tokenu uwierzytelniającego.");
    const payload = await this.verify(header.slice(7));
    const userId = payload.sub;
    if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) throw new AppError("unauthorized", 401, "Nieprawidłowy token.");

    const wsHeader = req.headers["x-workspace-id"];
    const requestedWs = typeof wsHeader === "string" && wsHeader ? wsHeader : null;
    if (requestedWs && !/^[0-9a-f-]{36}$/i.test(requestedWs)) throw new AppError("invalid_workspace", 400, "Nieprawidłowy identyfikator przestrzeni.");

    const rows = await this.db.tx(null, (t) =>
      t.sys<{ workspace_id: string; role: RequestContext["workspaceRole"]; timezone: string }>(
        `select m.workspace_id, m.role, p.timezone
           from public.workspace_members m
           join public.workspaces w on w.id = m.workspace_id
           join public.profiles p on p.id = m.user_id
          where m.user_id = $1 and ($2::uuid is null and w.kind = 'personal' and w.owner_id = $1 or m.workspace_id = $2::uuid)
          order by w.created_at limit 1`,
        [userId, requestedWs],
      ),
    );
    const row = rows[0];
    if (!row) {
      if (requestedWs) throw new AppError("workspace_forbidden", 403, "Brak dostępu do tej przestrzeni.");
      throw new AppError("profile_missing", 403, "Konto nie jest jeszcze zainicjowane.");
    }
    const tzHeader = req.headers["x-timezone"];
    const timezone = typeof tzHeader === "string" && isValidIanaTimezone(tzHeader) ? tzHeader : row.timezone;
    const deviceHeader = req.headers["x-device-id"];
    return {
      userId,
      workspaceId: row.workspace_id,
      workspaceRole: row.role,
      timezone,
      correlationId: (req.headers["x-correlation-id"] as string | undefined)?.slice(0, 64) || req.id || randomUUID(),
      ...(typeof deviceHeader === "string" && /^[0-9a-f-]{36}$/i.test(deviceHeader) ? { deviceId: deviceHeader } : {}),
    };
  }

  /** Tylko lokalny dev/test: token HS256 w formacie Supabase. */
  async signDevToken(userId: string, email: string): Promise<string> {
    if (!this.secret) throw new Error("Brak SUPABASE_JWT_SECRET");
    return new SignJWT({ email, role: "authenticated" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(userId)
      .setAudience("authenticated")
      .setIssuedAt()
      .setExpirationTime("12h")
      .sign(this.secret);
  }
}
