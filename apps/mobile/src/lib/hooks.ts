import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface Me {
  profile: { display_name: string | null; timezone: string; onboarding_completed_at: string | null };
  preferences: { autonomy_level: number; memory_enabled: boolean; quiet_hours_start: string | null; quiet_hours_end: string | null; default_morning_time: string; lock_screen_previews: boolean; transcript_retention_days: number };
  assistant: { name: string; persona: string; response_length: string; formality: string; address_form: string; language: string; speech_rate: number; voice_id: string | null };
  workspaces: Array<{ id: string; name: string; kind: string; role: string; is_demo: boolean }>;
  controls: { stopped: boolean };
  current_workspace_id: string;
}
export const useMe = (enabled = true) => useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/v1/me"), enabled });
