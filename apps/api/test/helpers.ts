import type { FastifyInstance } from "fastify";
import { loadConfig } from "../src/config.js";
import { buildApp, type AppDeps } from "../src/app.js";
import type { VoiceProvider } from "../src/services/voice.js";

export const NOW = new Date("2026-11-30T11:00:00Z"); // poniedziałek 12:00 Europe/Warsaw

export async function makeApp(env: Record<string, string> = {}, voice?: VoiceProvider): Promise<{ app: FastifyInstance; deps: AppDeps }> {
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/vero_test",
    SUPABASE_JWT_SECRET: "test-secret-test-secret-test-secret-123",
    AUTH_DEV_LOGIN: "true",
    INTEGRATIONS_MOCK: "true",
    RATE_LIMIT_PER_MINUTE: "10000",
    ...env,
  });
  return buildApp(config, { now: () => NOW, ...(voice ? { voice } : {}) });
}

let counter = 0;
export async function login(app: FastifyInstance, label = "user"): Promise<{ token: string; userId: string; h: Record<string, string> }> {
  counter += 1;
  const res = await app.inject({ method: "POST", url: "/v1/dev/login", payload: { email: `${label}-${counter}-${Date.now()}@test.local` } });
  if (res.statusCode !== 200) throw new Error(`login failed ${res.body}`);
  const { access_token, user_id } = res.json();
  return { token: access_token, userId: user_id, h: { authorization: `Bearer ${access_token}` } };
}

export async function cmd(app: FastifyInstance, h: Record<string, string>, text: string, extra: Record<string, unknown> = {}) {
  const res = await app.inject({ method: "POST", url: "/v1/commands", headers: h, payload: { text, ...extra } });
  return { status: res.statusCode, body: res.json() };
}
