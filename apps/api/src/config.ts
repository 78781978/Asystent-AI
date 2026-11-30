import { z } from "zod";

/**
 * Konfiguracja z env. Brak kluczy = jawnie oznaczony tryb "not_configured"/mock, nigdy udawana usługa.
 * Wartości sekretów nigdy nie są logowane.
 */
const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(8787),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().min(1),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_JWT_SECRET: z.string().min(16).optional(),
  AUTH_DEV_LOGIN: z.enum(["true", "false"]).default("false"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),
  ELEVENLABS_API_KEY: z.string().optional(),
  ELEVENLABS_AGENT_ID: z.string().optional(),
  ELEVENLABS_WEBHOOK_SECRET: z.string().optional(),
  /** Bazowy URL API (rezydencja danych wymaga ustawienia właściwego hosta — sprawdź w dokumentacji ElevenLabs). */
  ELEVENLABS_API_BASE: z.string().url().default("https://api.elevenlabs.io"),
  /** Przekazywane do SDK klienta (serverLocation). */
  ELEVENLABS_SERVER_LOCATION: z.enum(["us", "eu-residency", "in-residency", "global"]).default("us"),
  INTEGRATIONS_MOCK: z.enum(["true", "false"]).default("false"),
  CORS_ORIGINS: z.string().default(""),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().default(120),
});
export type AppConfig = z.infer<typeof Env> & {
  voiceConfigured: boolean;
  llmConfigured: boolean;
  devLoginEnabled: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = Env.parse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== "")));
  if (parsed.NODE_ENV === "production" && parsed.AUTH_DEV_LOGIN === "true") {
    throw new Error("AUTH_DEV_LOGIN nie może być włączony w produkcji");
  }
  if (!parsed.SUPABASE_JWT_SECRET && !parsed.SUPABASE_URL) {
    throw new Error("Wymagany SUPABASE_JWT_SECRET (HS256) lub SUPABASE_URL (JWKS) do weryfikacji tokenów");
  }
  return {
    ...parsed,
    voiceConfigured: Boolean(parsed.ELEVENLABS_API_KEY && parsed.ELEVENLABS_AGENT_ID),
    llmConfigured: Boolean(parsed.ANTHROPIC_API_KEY),
    devLoginEnabled: parsed.AUTH_DEV_LOGIN === "true" && parsed.NODE_ENV !== "production" && Boolean(parsed.SUPABASE_JWT_SECRET),
  };
}
