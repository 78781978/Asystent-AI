/**
 * Device Agent (spec §7) — wykonanie lokalne przez systemowe ekrany. Wynik to zawsze "otwarto ekran", nigdy "wysłano".
 * Capability Registry: statusy supported / requires_permission / requires_integration / requires_user_interaction / unsupported.
 */
import * as Linking from "expo-linking";
import { Platform } from "react-native";
import type { DeviceCapabilityStatus } from "@vero/contracts";

export type DeviceAction = { action: "open_url" | "dial" | "compose_sms" | "compose_email" | "navigate"; target: string; body?: string };

export const capabilityRegistry: Record<string, { status: DeviceCapabilityStatus; fallback: string }> = {
  dial: { status: "requires_user_interaction", fallback: "Wyświetl numer" },
  compose_sms: { status: "requires_user_interaction", fallback: "Szkic do skopiowania" },
  compose_email: { status: "requires_user_interaction", fallback: "Szkic" },
  navigate: { status: "requires_user_interaction", fallback: "Adres do skopiowania" },
  open_url: { status: "supported", fallback: "Pokaż link" },
  contacts: { status: "requires_permission", fallback: "Wpis wewnętrzny (V1)" },
  calendar_device: { status: "requires_permission", fallback: "Kalendarz wewnętrzny (V1: EventKit/CalendarProvider)" },
  alarm: { status: "unsupported", fallback: "Przypomnienie w aplikacji" },
  shortcuts: { status: Platform.OS === "ios" ? "requires_integration" : "requires_integration", fallback: "Instrukcja konfiguracji (V1)" },
};

export function actionUrl(a: DeviceAction): string {
  const enc = encodeURIComponent;
  switch (a.action) {
    case "dial": return `tel:${a.target.replace(/[^\d+]/g, "")}`;
    case "compose_sms": return `sms:${a.target.replace(/[^\d+]/g, "")}${a.body ? `${Platform.OS === "ios" ? "&" : "?"}body=${enc(a.body)}` : ""}`;
    case "compose_email": return `mailto:${a.target}${a.body ? `?body=${enc(a.body)}` : ""}`;
    case "navigate": return Platform.OS === "ios" ? `maps:?q=${enc(a.target)}` : `geo:0,0?q=${enc(a.target)}`;
    case "open_url": return /^https:\/\//.test(a.target) ? a.target : "";
  }
}

export async function runDeviceAction(a: DeviceAction): Promise<{ opened: boolean; fallback?: string }> {
  const url = actionUrl(a);
  if (!url) return { opened: false, fallback: "Dozwolone są tylko bezpieczne linki https." };
  try {
    if (await Linking.canOpenURL(url)) {
      await Linking.openURL(url);
      return { opened: true };
    }
  } catch {
    // brak obsługi w systemie
  }
  return { opened: false, fallback: capabilityRegistry[a.action]?.fallback };
}
