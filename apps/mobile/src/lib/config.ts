import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string; supabaseUrl?: string | null; supabaseAnonKey?: string | null; devLogin?: boolean };
export const appConfig = {
  apiUrl: (extra.apiUrl ?? "http://localhost:8787").replace(/\/$/, ""),
  supabaseUrl: extra.supabaseUrl ?? null,
  supabaseAnonKey: extra.supabaseAnonKey ?? null,
  devLogin: Boolean(extra.devLogin),
};
