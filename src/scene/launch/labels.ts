/**
 * Screen-anchored HTML labels for the Launch scene (orbit labels, Ap/Pe
 * markers, the rocket pill). The HUD renders the elements and registers them
 * here; the scene moves them every frame without React re-renders.
 */
import { HUD_FRAME, PIP } from './view'
export type LabelId =
  | 'rocket'
  | 'ring'
  | 'ringN'
  | 'attitude'
  | 'target'
  | 'ap'
  | 'pe'
  | 'pad'
  | 'burn'
  | 'debris'
  | 'nodes'
  | 'slot'
  | 'ship'
  | 'pip'
  | 'lat0'
  | 'lat1'
  | 'lon0'
  | 'lon1'
  | 'station'

/** Graticule labels: the two major parallels and two major meridians nearest the vehicle. */
export const GRID_LABELS = ['lat0', 'lat1', 'lon0', 'lon1'] as const

/** A label's drawn width, px: its first child's (0 when it is not mounted). */
export function labelWidth(id: LabelId): number {
  const el = els[id]?.firstElementChild
  return el instanceof HTMLElement ? el.offsetWidth : 0
}

/** Set a label's text (only touches the DOM when it changes). */
export function setLabelText(id: LabelId, text: string) {
  const el = els[id]
  if (el && el.textContent !== text) el.textContent = text
}

const els: Partial<Record<LabelId, HTMLElement>> = {}

/** Ref callback factory for the HUD. */
export function labelRef(id: LabelId) {
  return (el: HTMLElement | null) => {
    if (el) els[id] = el
    else delete els[id]
  }
}

/**
 * Show a label at CSS pixel (x, y), or hide it. `size` sets width and height
 * (rings). `compact` sets data-compact, which labels use to drop their text
 * and keep only the marker (when crowded).
 */
export function placeLabel(id: LabelId, visible: boolean, x = 0, y = 0, size?: number, compact = false) {
  const el = els[id]
  if (!el) return
  if (!visible || !Number.isFinite(x) || !Number.isFinite(y)) {
    if (el.style.visibility !== 'hidden') el.style.visibility = 'hidden'
    return
  }
  el.style.visibility = 'visible'
  const c = compact ? 'true' : 'false'
  if (el.dataset.compact !== c) el.dataset.compact = c
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
  if (size !== undefined) {
    const s = `${size.toFixed(1)}px`
    el.style.width = s
    el.style.height = s
  }
}

/**
 * What the craft's own marks cover on screen this frame, CSS px: the attitude
 * rings (a circle, with a little margin) and the pill and readout (boxes
 * x0, y0, x1, y1). Set by CraftOverlay; body names keep clear of them.
 */
export const craftMarks = {
  on: false,
  cx: 0,
  cy: 0,
  r: 0,
  boxes: [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ] as [number, number, number, number][],
}

/** Does the box (x0, y0)–(x1, y1), CSS px, overlap the craft's rings, pill or readout? */
export function hitsCraftMarks(x0: number, y0: number, x1: number, y1: number): boolean {
  const m = craftMarks
  if (!m.on) return false
  const nx = Math.min(x1, Math.max(x0, m.cx)) - m.cx
  const ny = Math.min(y1, Math.max(y0, m.cy)) - m.cy
  if (nx * nx + ny * ny < m.r * m.r) return true
  for (const b of m.boxes) if (b[2] > b[0] && x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return true
  return false
}

/** The attitude readout's height, px. */
const READOUT_H = 20
/** Clearance kept round the picture-in-picture inset, px. */
const INSET_GAP = 6

/**
 * Where the attitude readout goes (its top centre, CSS px): under the rings
 * (top at `below`), centred on `x`. While the picture-in-picture inset is
 * up (`inset`) and that would cover it: above the rings (top at `above`)
 * when that is clear of the inset and below the top bar, else under them
 * moved right, clear of the inset. `w` is its width.
 */
export function placeReadout(x: number, below: number, above: number, w: number, inset: boolean, out: [number, number]): [number, number] {
  out[0] = x
  out[1] = below
  if (!inset) return out
  const x0 = PIP.x - PIP.size / 2 - INSET_GAP, x1 = PIP.x + PIP.size / 2 + INSET_GAP
  const y0 = PIP.y - PIP.size / 2 - INSET_GAP, y1 = PIP.y + PIP.size / 2 + INSET_GAP
  const hits = (cx: number, top: number) => cx - w / 2 < x1 && cx + w / 2 > x0 && top < y1 && top + READOUT_H > y0
  if (!hits(x, below)) return out
  if (above >= HUD_FRAME.top + 4 && !hits(x, above)) {
    out[1] = above
    return out
  }
  out[0] = x1 + w / 2
  return out
}
