/**
 * Klient API VERO. Tożsamość wyłącznie z tokenu (backend weryfikuje), workspace z nagłówka (backend sprawdza członkostwo).
 * Każde żądanie ma correlation id. Brak sieci => ApiError("offline") — UI pokazuje stan offline, nie symuluje odpowiedzi.
 */
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { getLocales, getCalendars } from "expo-localization";
import { appConfig } from "./config";
import { getAccessToken } from "./session";
import { useUi } from "../state/ui";

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number, public body?: unknown) {
    super(message);
  }
}

export function deviceTimezone(): string {
  return getCalendars()[0]?.timeZone ?? "Europe/Warsaw";
}
export function deviceLocale(): string {
  return getLocales()[0]?.languageTag ?? "pl-PL";
}
export const newId = () => Crypto.randomUUID();

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const token = await getAccessToken();
  const deviceId = await SecureStore.getItemAsync("vero.device_id");
  const workspaceId = useUi.getState().workspaceId;
  let res: Response;
  try {
    res = await fetch(`${appConfig.apiUrl}${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(workspaceId ? { "x-workspace-id": workspaceId } : {}),
        ...(deviceId ? { "x-device-id": deviceId } : {}),
        "x-timezone": deviceTimezone(),
        "x-correlation-id": newId(),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    });
  } catch {
    throw new ApiError("offline", "Brak połączenia z internetem lub serwerem VERO.", 0);
  }
  const text = await res.text();
  const json = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const err = (json as { error?: { code: string; message: string } } | undefined)?.error;
    throw new ApiError(err?.code ?? `http_${res.status}`, err?.message ?? "Nieznany błąd serwera.", res.status, json);
  }
  return json as T;
}
