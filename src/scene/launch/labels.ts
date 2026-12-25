/**
 * Screen-anchored HTML labels for the Launch scene (orbit labels, Ap/Pe
 * markers, the rocket pill). The HUD renders the elements and registers them
 * here; the scene moves them every frame without React re-renders.
 */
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
