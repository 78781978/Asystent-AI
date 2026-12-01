import type { ExpoConfig } from "expo/config";

// Development Build wymagany (natywne moduły WebRTC/LiveKit dla ElevenLabs) — Expo Go nie jest wspierane.
const config: ExpoConfig = {
  name: "VERO",
  slug: "vero-lifeos",
  scheme: "vero",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "dark",
  backgroundColor: "#080B17",
  ios: {
    bundleIdentifier: "ai.vero.lifeos",
    supportsTablet: false,
    infoPlist: {
      NSMicrophoneUsageDescription: "VERO używa mikrofonu wyłącznie podczas rozmowy głosowej, którą sam(a) rozpoczynasz.",
      UIBackgroundModes: ["audio"],
    },
  },
  android: {
    package: "ai.vero.lifeos",
    permissions: ["android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS", "android.permission.POST_NOTIFICATIONS"],
    blockedPermissions: ["android.permission.READ_CONTACTS", "android.permission.ACCESS_FINE_LOCATION", "android.permission.SYSTEM_ALERT_WINDOW"],
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-sqlite",
    ["expo-notifications", { color: "#32E5FF" }],
    "@livekit/react-native-expo-plugin",
    "@config-plugins/react-native-webrtc",
  ],
  experiments: { typedRoutes: true },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8787",
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? null,
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? null,
    devLogin: process.env.EXPO_PUBLIC_DEV_LOGIN === "true",
    eas: { projectId: process.env.EAS_PROJECT_ID },
  },
};
export default config;
