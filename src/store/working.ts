import { create } from 'zustand'

/** Prediction level: whether the opened working is on screen (it can be hidden and brought back; opening it is what costs ★★★). */
export const useWorkingOpen = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}))