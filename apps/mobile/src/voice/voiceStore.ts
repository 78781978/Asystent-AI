import { create } from "zustand";

export interface Line { id: string; role: "user" | "assistant" | "system"; text: string }
interface VoiceState {
  lines: Line[];
  sessionId: string | null;
  startedAt: number | null;
  error: string | null;
  add: (l: Omit<Line, "id">) => void;
  setSession: (id: string | null) => void;
  setError: (e: string | null) => void;
  reset: () => void;
}
let n = 0;
export const useVoiceStore = create<VoiceState>((set) => ({
  lines: [], sessionId: null, startedAt: null, error: null,
  add: (l) => set((s) => ({ lines: [...s.lines.slice(-200), { ...l, id: String(++n) }] })),
  setSession: (sessionId) => set({ sessionId, startedAt: sessionId ? Date.now() : null }),
  setError: (error) => set({ error }),
  reset: () => set({ lines: [], sessionId: null, startedAt: null, error: null }),
}));
