/**
 * Act VIII · 8.3: the "decades" warp. Drag decay over years cannot be
 * stepped (a century is 10¹¹ RK4 steps); it runs on averaged elements
 * instead, the same model as `orbitLifetime`: Heun steps on the
 * orbit-averaged ⟨ȧ⟩, ⟨ė⟩ of the drag (`decayRates`, the thermosphere under
 * the solar activity of the moment), each step letting perigee fall at most a
 * tenth of the local scale height (at most 30 days). Ω, ω and the mean
 * anomaly move at the J₂ secular rates of the elements as they shrink. The
 * state handed back is the mean conic plus the J₂ short-period table of the
 * orbit it started from (meanElements.ts), so leaving the warp continues the
 * same orbit.
 *
 * Re-entry is called when the mean perigee reaches the floor the sim gives
 * (the top of the air, 141 km): from there the last orbits take hours.
 */
import { averageOrbit, oscFromMean, type J2Field, type MeanOrbit, type RailsPropagator } from './meanElements'
import { decayRates, j2SecularRates, thermosphereDensity, type MeanElements, type SolarActivity } from './perturbations'
import type { Vec3 } from './vec3'

const TWO_PI = 2 * Math.PI
const wrap = (x: number) => ((x % TWO_PI) + TWO_PI) % TWO_PI

/** Highest warp of the decades mode: ten years per second. */
export const MAX_WARP_DECADES = 315_576_000

export interface DecayModel {
  field: J2Field
  /** Ballistic coefficient C_d·A/m now, m²/kg (a sail deployed in flight changes it). */
  ballistic: () => number
  /** Solar activity at sim time t, s. */
  solar: (t: number) => SolarActivity
  /** Rotation of the air with the planet, rad/s. */
  omega: number
  density?: (h: number, s: SolarActivity) => number
}

export class DecayRails implements RailsPropagator {
  readonly maxWarp = MAX_WARP_DECADES
  /** The orbit the run started from (its short-period table, its phase origin). */
  orbit: MeanOrbit | null = null
  /** Mean elements at `lastT` (M carried as the λ advance from the orbit's t0 in `lambdaRun`). */
  mean: MeanElements | null = null
  /** Mean λ advanced since orbit.t0, rad (unwrapped). */
  private lambdaRun = 0
  /** Sim time the mean perigee reached the floor (null: not yet). */
  reentryT: number | null = null
  private readonly lastR: Vec3 = [NaN, NaN, NaN]
  private readonly lastV: Vec3 = [NaN, NaN, NaN]
  private lastT = NaN

  constructor(readonly model: DecayModel) {}

  continues(r: Readonly<Vec3>, v: Readonly<Vec3>, t: number): boolean {
    return t === this.lastT && r[0] === this.lastR[0] && r[1] === this.lastR[1] && r[2] === this.lastR[2] && v[0] === this.lastV[0] && v[1] === this.lastV[1] && v[2] === this.lastV[2]
  }

  propagate(r: Vec3, v: Vec3, t: number, dt: number, floorRadius: number): number {
    if (!(dt > 0) || this.reentryT !== null) return 0
    const { field } = this.model
    if (!this.orbit || !this.mean || !this.continues(r, v, t)) {
      const m = averageOrbit(r, v, t, field)
      if (!m) return 0
      this.orbit = m
      this.mean = { ...m.classical }
      this.lambdaRun = 0
    }
    const el = this.mean
    if (el.a * (1 - el.e) <= floorRadius) return 0
    const R = field.R
    const dens = this.model.density ?? thermosphereDensity
    const opts = { mu: field.mu, radius: R, omega: this.model.omega, density: dens }
    let tt = t
    const end = t + dt
    const B = this.model.ballistic()
    while (tt < end) {
      const s = this.model.solar(tt)
      const hp = el.a * (1 - el.e) - R
      const H = Math.max(1_000, -50 / Math.log(dens(hp + 50, s) / dens(hp, s)))
      const k1 = decayRates(el.a, el.e, el.inc, B, s, opts)
      const rpDot = k1.aDot * (1 - el.e) - el.a * k1.eDot
      let h = Math.min(30 * 86_400, (0.1 * H) / Math.max(1e-30, -rpDot), end - tt)
      h = Math.max(h, Math.min(10, end - tt))
      const a1 = el.a + k1.aDot * h
      const e1 = Math.max(0, el.e + k1.eDot * h)
      const k2 = decayRates(a1, e1, el.inc, B, this.model.solar(tt + h), opts)
      const aNew = el.a + 0.5 * (k1.aDot + k2.aDot) * h
      const eNew = Math.max(0, el.e + 0.5 * (k1.eDot + k2.eDot) * h)
      // J₂ secular motion of the angles over the step, at the start and end elements (trapezoid).
      const j0 = j2SecularRates(el.a, el.e, el.inc, field.mu, R, field.J2)
      const j1 = j2SecularRates(aNew, eNew, el.inc, field.mu, R, field.J2)
      let frac = 1
      if (aNew * (1 - eNew) <= floorRadius) {
        // The floor inside this step: stop at the crossing (perigee linear over the step).
        const rp0 = el.a * (1 - el.e), rp1 = aNew * (1 - eNew)
        frac = Math.max(0, Math.min(1, (rp0 - floorRadius) / Math.max(1e-9, rp0 - rp1)))
      }
      const hh = h * frac
      el.raan = wrap(el.raan + 0.5 * (j0.raanDot + j1.raanDot) * hh)
      el.argp = wrap(el.argp + 0.5 * (j0.argpDot + j1.argpDot) * hh)
      const dl = 0.5 * (j0.argpDot + j0.meanAnomalyDot + j1.argpDot + j1.meanAnomalyDot) * hh
      el.M = wrap(el.M + dl - 0.5 * (j0.argpDot + j1.argpDot) * hh)
      this.lambdaRun += dl
      el.a = el.a + (aNew - el.a) * frac
      el.e = el.e + (eNew - el.e) * frac
      tt += hh
      if (frac < 1) {
        this.reentryT = tt
        break
      }
    }
    this.write(tt, r, v)
    return tt - t
  }

  /** The state at time t: the mean conic with the start orbit's short-period table, keyed on the λ run. */
  private write(t: number, r: Vec3, v: Vec3) {
    const m = this.orbit!
    const el = this.mean!
    const dw = el.argp - m.classical.argp
    oscFromMean(m, el, m.circular ? this.lambdaRun : this.lambdaRun - dw, dw, r, v)
    this.lastR[0] = r[0]; this.lastR[1] = r[1]; this.lastR[2] = r[2]
    this.lastV[0] = v[0]; this.lastV[1] = v[1]; this.lastV[2] = v[2]
    this.lastT = t
  }

  /** Mean perigee and apogee altitudes now, m (null before the first rails step). */
  apsides(): { pe: number; ap: number } | null {
    const el = this.mean
    if (!el) return null
    const R = this.model.field.R
    return { pe: el.a * (1 - el.e) - R, ap: el.a * (1 + el.e) - R }
  }
}
