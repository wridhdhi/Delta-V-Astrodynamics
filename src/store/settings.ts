import { create } from 'zustand'

/**
 * Display settings (Settings dialog in the top bar). Display only: none of
 * them changes the simulation. Saved in this browser.
 */

/** Light: the mockup's pale backdrop throughout. Space: daylight sky on the pad, darkening to black space with altitude and zoom. */
export type SkyMode = 'light' | 'space'
/** Flow: a stream of small particles carried by the jet and a curl-noise flow field. Billows: soft lit cloud billboards. */
export type SmokeStyle = 'flow' | 'billows'

export interface Settings {
  sky: SkyMode
  /** Blue atmosphere halo round the planet, with a blue tint toward the limb. */
  atmosphere: boolean
  smoke: SmokeStyle
  /** Opacity of the HUD panels' white backing, 0.5–1 (more see-through ↔ solid). */
  panelOpacity: number
}

export const DEFAULT_SETTINGS: Settings = { sky: 'space', atmosphere: true, smoke: 'flow', panelOpacity: 0.95 }

/** Panel opacity range in the Settings dialog. */
export const PANEL_OPACITY_MIN = 0.5

const STORAGE_KEY = 'deltav.settings.v1'

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Settings> | null
    if (!raw) return DEFAULT_SETTINGS
    return {
      sky: raw.sky === 'light' || raw.sky === 'space' ? raw.sky : DEFAULT_SETTINGS.sky,
      atmosphere: typeof raw.atmosphere === 'boolean' ? raw.atmosphere : DEFAULT_SETTINGS.atmosphere,
      // Older saves ('procedural', 'sprite') move to the new default, Flow.
      smoke: raw.smoke === 'billows' ? 'billows' : DEFAULT_SETTINGS.smoke,
      panelOpacity:
        typeof raw.panelOpacity === 'number' && Number.isFinite(raw.panelOpacity)
          ? Math.min(1, Math.max(PANEL_OPACITY_MIN, raw.panelOpacity))
          : DEFAULT_SETTINGS.panelOpacity,
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

interface SettingsState extends Settings {
  set: (patch: Partial<Settings>) => void
  reset: () => void
}

function save(s: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
  } catch {
    // Storage blocked: the settings last for this visit.
  }
}

export const useSettings = create<SettingsState>((set, get) => ({
  ...load(),
  set: (patch) => {
    set(patch)
    const { sky, atmosphere, smoke, panelOpacity } = get()
    save({ sky, atmosphere, smoke, panelOpacity })
  },
  reset: () => {
    set(DEFAULT_SETTINGS)
    save(DEFAULT_SETTINGS)
  },
}))
