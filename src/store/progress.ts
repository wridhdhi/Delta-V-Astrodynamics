import { create } from 'zustand'
import { loadProgress, recordFlight, saveProgress, type Progress, type Stars } from '@/game/progress'

interface ProgressStore {
  progress: Progress
  /** Session ids already recorded (a result is counted once). */
  recorded: Set<number>
  record: (sessionId: number, levelId: string, stars: Stars, margin: number | null) => void
  replace: (p: Progress) => void
}

/** Progress, kept in localStorage. */
export const useProgress = create<ProgressStore>((set, get) => ({
  progress: loadProgress(),
  recorded: new Set(),
  record: (sessionId, levelId, stars, margin) => {
    if (get().recorded.has(sessionId)) return
    const progress = recordFlight(get().progress, levelId, stars, margin)
    saveProgress(progress)
    set((s) => ({ progress, recorded: new Set(s.recorded).add(sessionId) }))
  },
  replace: (progress) => {
    saveProgress(progress)
    set({ progress })
  },
}))
