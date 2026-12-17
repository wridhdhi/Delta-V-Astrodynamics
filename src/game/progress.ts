/**
 * Player progress (best result per level) and the save code that carries it,
 * with the current build, to another device. Pure: storage is injected.
 *
 * Save code: "DV1-" + base64(JSON { v: 1, progress, build }). Untrusted on
 * import: every field is validated, unknown fields are dropped.
 */
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { parseBuild } from './save'

export const PROGRESS_KEY = 'deltav.progress.v1'
const CODE_PREFIX = 'DV1-'

export type Stars = 0 | 1 | 2 | 3

export interface LevelProgress {
  /** Best stars so far. */
  stars: Stars
  completed: boolean
  attempts: number
  /** Best final margin on a completed flight (fraction of Need), or null. */
  bestMargin: number | null
}

export interface Progress {
  v: 1
  levels: Record<string, LevelProgress>
}

export const EMPTY_PROGRESS: Progress = { v: 1, levels: {} }

const LEVEL_ID = /^\d{1,2}\.\d{1,2}$/

function parseLevel(x: unknown): LevelProgress | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Record<string, unknown>
  const stars = o.stars
  if (stars !== 0 && stars !== 1 && stars !== 2 && stars !== 3) return null
  const attempts = typeof o.attempts === 'number' && Number.isFinite(o.attempts) ? Math.max(0, Math.floor(o.attempts)) : 0
  const bestMargin = typeof o.bestMargin === 'number' && Number.isFinite(o.bestMargin) ? o.bestMargin : null
  return { stars, completed: o.completed === true || stars > 0, attempts, bestMargin }
}

/** Validate untrusted data into Progress (invalid levels are dropped), or null. */
export function parseProgress(data: unknown): Progress | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  if (d.v !== 1 || !d.levels || typeof d.levels !== 'object') return null
  const levels: Record<string, LevelProgress> = {}
  for (const [id, raw] of Object.entries(d.levels as Record<string, unknown>)) {
    if (!LEVEL_ID.test(id)) continue
    const lp = parseLevel(raw)
    if (lp) levels[id] = lp
  }
  return { v: 1, levels }
}

/** Fold one flight's result into the progress (best of each, attempts counted). */
export function recordFlight(p: Progress, levelId: string, stars: Stars, margin: number | null): Progress {
  const old = p.levels[levelId] ?? { stars: 0, completed: false, attempts: 0, bestMargin: null }
  const done = stars > 0
  const bestMargin =
    done && margin !== null && (old.bestMargin === null || margin > old.bestMargin) ? margin : old.bestMargin
  return {
    v: 1,
    levels: {
      ...p.levels,
      [levelId]: {
        stars: Math.max(old.stars, stars) as Stars,
        completed: old.completed || done,
        attempts: old.attempts + 1,
        bestMargin,
      },
    },
  }
}

export function totalStars(p: Progress): number {
  return Object.values(p.levels).reduce((n, l) => n + l.stars, 0)
}

export function loadProgress(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Progress {
  try {
    const raw = storage?.getItem(PROGRESS_KEY)
    return (raw && parseProgress(JSON.parse(raw))) || EMPTY_PROGRESS
  } catch {
    return EMPTY_PROGRESS
  }
}

export function saveProgress(p: Progress, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): boolean {
  try {
    storage?.setItem(PROGRESS_KEY, JSON.stringify(p))
    return Boolean(storage)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Save code
// ---------------------------------------------------------------------------

const toBase64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))
const fromBase64 = (b: string) => new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)))

export function encodeSaveCode(progress: Progress, build: VehicleConfig): string {
  return CODE_PREFIX + toBase64(JSON.stringify({ v: 1, progress, build }))
}

export type DecodeResult = { ok: true; progress: Progress; build: VehicleConfig } | { ok: false; error: string }

export function decodeSaveCode(code: string): DecodeResult {
  const text = code.replace(/\s+/g, '')
  if (!text.startsWith(CODE_PREFIX)) return { ok: false, error: 'This is not a Delta-V save code (it should start with DV1-).' }
  let data: unknown
  try {
    data = JSON.parse(fromBase64(text.slice(CODE_PREFIX.length)))
  } catch {
    return { ok: false, error: 'The code is damaged: it could not be read. Copy it again in full.' }
  }
  if (!data || typeof data !== 'object' || (data as { v?: unknown }).v !== 1) {
    return { ok: false, error: 'The code is from an unknown version.' }
  }
  const d = data as Record<string, unknown>
  const progress = parseProgress(d.progress)
  if (!progress) return { ok: false, error: 'The code has no valid progress in it.' }
  const build = d.build === undefined ? DEFAULT_VEHICLE : parseBuild(d.build)
  if (!build) return { ok: false, error: 'The rocket in the code is not valid.' }
  return { ok: true, progress, build }
}
