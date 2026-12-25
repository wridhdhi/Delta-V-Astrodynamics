/**
 * The propellant in each liquid tank, for the Vehicle card's cutaways: how
 * full, how the surface tilts with the slosh, whether it sits over the outlet
 * or floats. Read from the sim state (display only: on classic levels the
 * coverage is 1 because the classic model has no outlet to uncover).
 */
import { DEG } from '@/sim/constants'
import { pendulumLength } from '@/sim/fluid'
import { LAYOUT, liquidHeight, TANK_IDS, tankLength, type TankId } from '@/sim/layout'
import type { Simulation } from '@/sim/simulation'

export interface TankHud {
  id: TankId
  /** Propellant in the tank, share of its capacity (0..1). */
  fill: number
  /**
   * Free-surface tilt, deg: the slosh pendulum's angle (the surface stays square to it), signed
   * toward body +x, or +z when that swing is the larger.
   */
  tiltDeg: number
  /** The liquid sits on the tank bottom over the feed (an engine can light without an ullage burn). */
  settled: boolean
  /** Share of the outlet's critical submergence the liquid covers, 0..1 (1 in the classic model). */
  coverage: number
  /** Nothing holds the liquid on the bottom: free fall, or the air braking a coast. */
  floating: boolean
  /** Unusable residual, share of capacity (0 in the classic model). */
  residual: number
  /** Height of the liquid's centre in the tank, share of the tank's length (0 bottom, 1 top). */
  centroid: number
}

/** One row per liquid tank still on the vehicle, Stage 1 first. */
export function tankHud(sim: Simulation): TankHud[] {
  const s = sim.state
  if (s.crashed) return []
  const out: TankHud[] = []
  let floating: boolean | null = null
  for (const id of TANK_IDS) {
    const st = s.stages[id]
    if (!st.attached) continue
    floating ??= sim.propellantFloating()
    const cap = sim.spec[id].fuelCapacity
    const fill = st.fuel / cap
    const L = s.liquid[id]
    const len = pendulumLength(liquidHeight(id, fill), LAYOUT.core.r)
    const d = Math.abs(L.dx) >= Math.abs(L.dz) ? L.dx : L.dz
    out.push({
      id,
      fill,
      tiltDeg: Math.atan(d / len) / DEG,
      settled: L.settled,
      coverage: sim.feedCoverage(id),
      floating,
      residual: sim.residual(id) / cap,
      centroid: Math.min(1, Math.max(0, (L.u - LAYOUT[id].tank[0]) / tankLength(id))),
    })
  }
  return out
}
