import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import type { AppConfig } from "./config.js";
import { Db } from "./db.js";
import { Authenticator, type RequestContext } from "./auth.js";
import { AppError, sanitizeError } from "./lib/errors.js";
import { LlmPlanner } from "./services/llmPlanner.js";
import { ElevenLabsVoiceProvider, type VoiceProvider } from "./services/voice.js";
import { registerCommandRoutes } from "./routes/commands.js";
import { registerDataRoutes } from "./routes/data.js";
import { registerAccountRoutes } from "./routes/account.js";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
  }
}

export interface AppDeps {
  config: AppConfig;
  db: Db;
  auth: Authenticator;
  planner: LlmPlanner;
  voice: VoiceProvider;
  now: () => Date;
  ctx: (req: FastifyRequest) => Promise<RequestContext>;
}

export async function buildApp(config: AppConfig, overrides: Partial<Pick<AppDeps, "voice" | "planner" | "now" | "db">> = {}): Promise<{ app: FastifyInstance; deps: AppDeps }> {
  const app = Fastify({
    logger: config.NODE_ENV === "test" ? false : {
      level: "info",
      // Nie logujemy nagłówków autoryzacji ani treści — tylko metadane (spec §58).
      redact: ["req.headers.authorization", "req.headers.cookie"],
    },
    genReqId: (req) => (typeof req.headers["x-correlation-id"] === "string" ? req.headers["x-correlation-id"].slice(0, 64) : randomUUID()),
    bodyLimit: 1_000_000,
  });

  // Surowe body potrzebne do weryfikacji podpisów webhooków.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    req.rawBody = body as string;
    if (!body) return done(null, {});
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new AppError("invalid_json", 400, "Nieprawidłowy JSON."), undefined);
    }
  });

  await app.register(cors, {
    origin: config.CORS_ORIGINS ? config.CORS_ORIGINS.split(",").map((s) => s.trim()) : false,
  });
  await app.register(rateLimit, {
    max: config.RATE_LIMIT_PER_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: (req) => req.headers.authorization?.slice(-24) ?? req.ip,
  });

  const db = overrides.db ?? new Db(config.DATABASE_URL);
  const auth = new Authenticator(config, db);
  const deps: AppDeps = {
    config,
    db,
    auth,
    planner: overrides.planner ?? new LlmPlanner(config),
    voice: overrides.voice ?? new ElevenLabsVoiceProvider(config),
    now: overrides.now ?? (() => new Date()),
    ctx: (req) => auth.context(req),
  };

  app.setErrorHandler((error, req, reply) => {
    const correlation_id = req.id;
    if (error instanceof ZodError) {
      return reply.status(400).send({ error: { code: "invalid_request", message: "Nieprawidłowe dane wejściowe.", correlation_id, issues: error.issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message })) } });
    }
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({ error: { code: error.code, message: error.message, correlation_id } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: { code: status === 429 ? "rate_limited" : "bad_request", message: status === 429 ? "Zbyt wiele żądań — spróbuj za chwilę." : "Nieprawidłowe żądanie.", correlation_id } });
    }
    const safe = sanitizeError(error);
    req.log.error({ err_code: safe.code, pg_code: (error as { code?: string }).code, correlation_id }, "request failed");
    const code = safe.code === "permission_denied" ? 403 : safe.code === "duplicate" ? 409 : safe.code === "invalid_reference" || safe.code === "constraint_violation" ? 400 : 500;
    return reply.status(code).send({ error: { code: safe.code, message: safe.message, correlation_id } });
  });

  app.get("/health", async () => {
    await db.tx(null, (t) => t.sys("select 1"));
    return { ok: true };
  });

  registerCommandRoutes(app, deps);
  registerDataRoutes(app, deps);
  registerAccountRoutes(app, deps);

  app.addHook("onClose", async () => {
    if (!overrides.db) await db.close();
  });
  return { app, deps };
}
