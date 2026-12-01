/**
 * Sesja użytkownika: Supabase Auth (produkcja) lub lokalny dev-login API (tylko dev, jawnie oznaczony).
 * Tokeny przechowywane w Expo SecureStore. Po wylogowaniu czyścimy lokalny cache użytkownika (spec §48).
 */
import * as SecureStore from "expo-secure-store";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { appConfig } from "./config";

const secureStorage = {
  getItem: (k: string) => SecureStore.getItemAsync(k),
  setItem: (k: string, v: string) => SecureStore.setItemAsync(k, v),
  removeItem: (k: string) => SecureStore.deleteItemAsync(k),
};

export const supabase: SupabaseClient | null =
  appConfig.supabaseUrl && appConfig.supabaseAnonKey
    ? createClient(appConfig.supabaseUrl, appConfig.supabaseAnonKey, {
        auth: { storage: secureStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
      })
    : null;

const DEV_TOKEN_KEY = "vero.dev_token";

export async function getAccessToken(): Promise<string | null> {
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }
  return SecureStore.getItemAsync(DEV_TOKEN_KEY);
}

export async function signInWithEmailOtp(email: string): Promise<void> {
  if (!supabase) throw new Error("Supabase nie jest skonfigurowany (EXPO_PUBLIC_SUPABASE_URL / ANON_KEY).");
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  if (error) throw error;
}

export async function verifyEmailOtp(email: string, token: string): Promise<void> {
  if (!supabase) throw new Error("Supabase nie jest skonfigurowany.");
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) throw error;
}

export async function devLogin(email: string): Promise<void> {
  const res = await fetch(`${appConfig.apiUrl}/v1/dev/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) });
  if (!res.ok) throw new Error("Dev login niedostępny na tym serwerze.");
  const body = (await res.json()) as { access_token: string };
  await SecureStore.setItemAsync(DEV_TOKEN_KEY, body.access_token);
}

export async function signOut(): Promise<void> {
  if (supabase) await supabase.auth.signOut();
  await SecureStore.deleteItemAsync(DEV_TOKEN_KEY);
  await SecureStore.deleteItemAsync("vero.device_id");
}
