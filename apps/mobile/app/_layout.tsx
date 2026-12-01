import React, { useEffect, useState } from "react";
import { Stack, router, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { SafeAreaProvider } from "react-native-safe-area-context";
import NetInfo from "@react-native-community/netinfo";
import * as Notifications from "expo-notifications";
import { colors } from "../src/theme/tokens";
import { useUi } from "../src/state/ui";
import { getAccessToken } from "../src/lib/session";
import { flush } from "../src/lib/outbox";
import { handleNotificationResponse, setupNotificationCategories } from "../src/lib/notifications";
import { VeroVoiceProvider } from "../src/voice/VoiceProvider";
import { useMe } from "../src/lib/hooks";
import { ApiError } from "../src/lib/api";
import { LoadingState } from "../src/components/ui";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (n, e) => !(e instanceof ApiError && (e.status === 401 || e.status === 403 || e.code === "offline")) && n < 2, staleTime: 15_000 } },
});

function AuthGate({ children }: { children: React.ReactNode }) {
  const segments = useSegments();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => { void getAccessToken().then(setToken); }, [segments]);
  const me = useMe(!!token);
  useEffect(() => {
    const top = segments[0] as string | undefined;
    if (token === undefined) return;
    if (!token && top !== "login") router.replace("/login");
    else if (token && me.data && !me.data.profile.onboarding_completed_at && top !== "onboarding") router.replace("/onboarding");
    else if (me.error instanceof ApiError && me.error.status === 401 && top !== "login") router.replace("/login");
  }, [token, me.data, me.error, segments]);
  if (token === undefined) return <LoadingState />;
  return <>{children}</>;
}

function Background() {
  const qc = useQueryClient();
  const setOnline = useUi((s) => s.setOnline);
  useEffect(() => {
    void setupNotificationCategories();
    const net = NetInfo.addEventListener((st) => {
      const online = Boolean(st.isConnected && st.isInternetReachable !== false);
      setOnline(online);
      if (online) void flush().then((r) => { if (r.sent) void qc.invalidateQueries(); });
    });
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      void handleNotificationResponse(r).then((url) => {
        void qc.invalidateQueries();
        if (url?.startsWith("vero://")) router.push(url.replace("vero://", "/").replace(/^\/home$/, "/") as never);
      });
    });
    return () => { net(); sub.remove(); };
  }, [qc, setOnline]);
  return null;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <VeroVoiceProvider>
          <StatusBar style="light" />
          <Background />
          <AuthGate>
            <Stack screenOptions={{ headerStyle: { backgroundColor: colors.midnight }, headerTintColor: colors.text, contentStyle: { backgroundColor: colors.midnight } }}>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="login" options={{ headerShown: false }} />
              <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
              <Stack.Screen name="tasks/index" options={{ title: "Zadania" }} />
              <Stack.Screen name="tasks/[id]" options={{ title: "Zadanie" }} />
              <Stack.Screen name="notes/index" options={{ title: "Notatki" }} />
              <Stack.Screen name="notes/[id]" options={{ title: "Notatka" }} />
              <Stack.Screen name="reminders/index" options={{ title: "Przypomnienia" }} />
              <Stack.Screen name="conversation/[id]" options={{ title: "Rozmowa" }} />
              <Stack.Screen name="settings/privacy" options={{ title: "Prywatność" }} />
            </Stack>
          </AuthGate>
        </VeroVoiceProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
