import { create } from "zustand";
import type { OrbState } from "../theme/tokens";

interface UiState {
  workspaceId: string | null;
  orb: OrbState;
  online: boolean;
  setWorkspace: (id: string | null) => void;
  setOrb: (s: OrbState) => void;
  setOnline: (v: boolean) => void;
}

export const useUi = create<UiState>((set) => ({
  workspaceId: null,
  orb: "idle",
  online: true,
  setWorkspace: (workspaceId) => set({ workspaceId }),
  setOrb: (orb) => set({ orb }),
  setOnline: (online) => set({ online }),
}));
