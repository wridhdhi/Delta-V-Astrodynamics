import { create } from 'zustand'
import type { View } from '@/input/keymap'
import { getLevel, hasLevel, LEVELS, resolveSite, type ActId } from '@/game/levels'
import { loadProgress } from '@/game/progress'

export type Modal = 'none' | 'shortcuts' | 'savecode' | 'settings'

const STORAGE_KEY = 'deltav.selection.v1'

interface Selection {
  levelId: string
  /** Chosen launch site per level id. */
  sites: Record<string, string>
}

/** The level to open with: the saved choice, else the first level not yet completed. */
function initialSelection(): Selection {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Selection> | null
    if (raw && typeof raw.levelId === 'string' && hasLevel(raw.levelId)) {
      const sites: Record<string, string> = {}
      for (const [id, site] of Object.entries(raw.sites ?? {})) {
        if (hasLevel(id) && typeof site === 'string' && resolveSite(getLevel(id), site).id === site) sites[id] = site
      }
      return { levelId: raw.levelId, sites }
    }
  } catch {
    // Unreadable storage: start fresh.
  }
  const progress = loadProgress()
  const first = LEVELS.find((l) => !progress.levels[l.id]?.completed) ?? LEVELS[LEVELS.length - 1]!
  return { levelId: first.id, sites: {} }
}

function persist(sel: Selection) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sel))
  } catch {
    // Storage full or blocked: the choice lasts for this visit only.
  }
}

interface AppState {
  view: View
  modal: Modal
  levelId: string
  sites: Record<string, string>
  vehicleName: string
  setView: (view: View) => void
  setModal: (modal: Modal) => void
  toggleShortcuts: () => void
  setLevel: (id: string) => void
  setSite: (levelId: string, siteId: string) => void
}

const initial = initialSelection()

export const useApp = create<AppState>((set, get) => ({
  view: 'design',
  modal: 'none',
  levelId: initial.levelId,
  sites: initial.sites,
  vehicleName: 'Kestrel-1',
  setView: (view) => set({ view }),
  setModal: (modal) => set({ modal }),
  toggleShortcuts: () => set((s) => ({ modal: s.modal === 'shortcuts' ? 'none' : 'shortcuts' })),
  setLevel: (levelId) => {
    if (!hasLevel(levelId)) return
    set({ levelId })
    persist({ levelId, sites: get().sites })
  },
  setSite: (levelId, siteId) => {
    const sites = { ...get().sites, [levelId]: siteId }
    set({ sites })
    persist({ levelId: get().levelId, sites })
  },
}))

/** The chosen site id for the current level (null: the level default). */
export function currentSiteId(s: Pick<AppState, 'levelId' | 'sites'>): string | null {
  return s.sites[s.levelId] ?? null
}

/** The act of the current level (sets which engines are unlocked). */
export function currentAct(s: Pick<AppState, 'levelId'>): ActId {
  return getLevel(s.levelId).act
}
