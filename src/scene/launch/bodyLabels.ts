/**
 * Body names beside their discs (VoyageScene, FieldScene), kept off the
 * craft's attitude rings, pill and readout.
 */
import type { Vec3 } from '@/sim/vec3'
import { hitsCraftMarks } from './labels'
import { view } from './view'

/** Gap between the disc's corner point and the name, px. */
const GAP = 4
/** Corners tried in turn (screen x right, y down): upper right (the default), upper left, lower right, lower left. */
const CORNERS: readonly (readonly [number, number])[] = [
  [1, -1],
  [-1, -1],
  [1, 1],
  [-1, 1],
]
/** A name's drawn size, px (measured once: the text never changes). */
const sizes = new WeakMap<HTMLElement, readonly [number, number]>()

/**
 * Place a body's name `el` (inside an Html anchored at the disc's centre `c`,
 * world frame) at the first corner of the drawn disc (radius `R`, display
 * units) clear of the craft's marks. When no corner is clear the name drops
 * its text (data-compact), so it never sits on the rings.
 */
export function placeBodyName(el: HTMLElement | null, c: Readonly<Vec3>, R: number) {
  if (!el) return
  let wh = sizes.get(el)
  if (!wh && el.offsetWidth > 0) {
    wh = [el.offsetWidth, el.offsetHeight]
    sizes.set(el, wh)
  }
  const [w, h] = wh ?? [40, 15]
  const px = view.mPerPx
  const sx = view.widthPx / 2 + (c[0] * view.right[0] + c[1] * view.right[1] + c[2] * view.right[2]) / px
  const sy = view.heightPx / 2 - (c[0] * view.up[0] + c[1] * view.up[1] + c[2] * view.up[2]) / px
  const o = (0.72 * R) / px + 3
  let pick = CORNERS[0]!
  let clear = false
  for (const k of CORNERS) {
    const x0 = k[0] > 0 ? sx + o + GAP : sx - o - GAP - w
    const y0 = k[1] < 0 ? sy - o - h : sy + o
    if (!hitsCraftMarks(x0, y0, x0 + w, y0 + h)) {
      pick = k
      clear = true
      break
    }
  }
  const dx = pick[0] > 0 ? o + GAP : -o - GAP - w
  const dy = pick[1] < 0 ? -o - h : o
  const t = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`
  if (el.style.transform !== t) el.style.transform = t
  const compact = clear ? 'false' : 'true'
  if (el.dataset.compact !== compact) el.dataset.compact = compact
}
