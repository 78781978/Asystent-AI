/**
 * Powiadomienia (spec §9, §37). Zgoda proszona w kontekście (np. przy pierwszym przypomnieniu), nie hurtowo w onboardingu.
 * Akcje z powiadomienia nigdy nie zatwierdzają działań R2/R3 — zgody wymagają otwarcia ApprovalSheet.
 */
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { api } from "./api";

export async function setupNotificationCategories(): Promise<void> {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  await Notifications.setNotificationCategoryAsync("reminder", [
    { identifier: "done", buttonTitle: "Wykonane", options: { opensAppToForeground: false } },
    { identifier: "snooze_1h", buttonTitle: "Za godzinę", options: { opensAppToForeground: false } },
    { identifier: "tomorrow", buttonTitle: "Jutro", options: { opensAppToForeground: false } },
  ]);
  await Notifications.setNotificationCategoryAsync("approval", [
    { identifier: "open", buttonTitle: "Sprawdź", options: { opensAppToForeground: true } },
  ]);
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", { name: "VERO", importance: Notifications.AndroidImportance.HIGH });
  }
}

/** Obsługa akcji z powiadomienia przypomnienia — wywołuje API (autoryzacja tokenem użytkownika). */
export async function handleNotificationResponse(r: Notifications.NotificationResponse): Promise<string | null> {
  const data = r.notification.request.content.data as { reminder_id?: string; url?: string };
  if (data.reminder_id) {
    if (r.actionIdentifier === "done") await api(`/v1/reminders/${data.reminder_id}`, { method: "PATCH", body: { status: "done" } });
    if (r.actionIdentifier === "snooze_1h") await api(`/v1/reminders/${data.reminder_id}`, { method: "PATCH", body: { snooze_minutes: 60 } });
    if (r.actionIdentifier === "tomorrow") await api(`/v1/reminders/${data.reminder_id}`, { method: "PATCH", body: { snooze_tomorrow: true } });
  }
  return typeof data.url === "string" ? data.url : null;
}

export type PermissionState = "granted" | "denied" | "undetermined";

export async function notificationPermission(): Promise<PermissionState> {
  const s = await Notifications.getPermissionsAsync();
  return s.granted ? "granted" : s.canAskAgain ? "undetermined" : "denied";
}

/** Prosi o zgodę (gdy użytkownik świadomie włącza powiadomienia) i rejestruje urządzenie w backendzie. */
export async function enableNotificationsAndRegister(): Promise<PermissionState> {
  let status = await notificationPermission();
  if (status === "undetermined") {
    const r = await Notifications.requestPermissionsAsync();
    status = r.granted ? "granted" : "denied";
  }
  let token: string | null = null;
  if (status === "granted" && Device.isDevice) {
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
    token = (await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
  }
  await registerDevice(token, status);
  return status;
}

export async function registerDevice(pushToken: string | null, permission: PermissionState): Promise<void> {
  const res = await api<{ device_id: string }>("/v1/devices", {
    method: "POST",
    body: { platform: Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "web", push_token: pushToken, push_provider: pushToken ? "expo" : undefined, os_version: String(Platform.Version), app_version: Constants.expoConfig?.version, notifications_permission: permission },
  });
  await SecureStore.setItemAsync("vero.device_id", res.device_id);
}

/** Wylogowanie: odsubskrybuj urządzenie w backendzie (best effort) i usuń lokalne powiadomienia. */
export async function unregisterDevice(): Promise<void> {
  const id = await SecureStore.getItemAsync("vero.device_id");
  if (id) await api(`/v1/devices/${id}`, { method: "DELETE" }).catch(() => undefined);
  await Notifications.cancelAllScheduledNotificationsAsync().catch(() => undefined);
}
