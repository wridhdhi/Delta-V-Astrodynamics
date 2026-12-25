/**
 * Act XIII (Grand Tour): pieces the four mid-mission flights share — the
 * knob a level offers in the Design view, number formats, the trail, rings
 * and conics for the view, and a steered burn on a velocity-to-go.
 */
import { G0 } from '@/sim/constants'
import { propagateConic } from '@/sim/conics'
import type { Simulation } from '@/sim/simulation'
import type { StageId } from '@/sim/vehicle'
import { dot3, len3, normalize3, sub3, type Vec3 } from '@/sim/vec3'

export const DAY = 86_400

/** The one choice an Act XIII level offers (Design view), with its range. */
export interface TourKnob {
  min: number
  max: number
  step: number
  default: number
}

export function knobValue(k: TourKnob, x: number | undefined): number {
  const v = x === undefined || !Number.isFinite(x) ? k.default : x
  const n = Math.round((Math.min(k.max, Math.max(k.min, v)) - k.min) / k.step)
  return k.min + n * k.step
}

export function validKnob(k: unknown): boolean {
  const o = k as TourKnob
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  return !!o && num(o.min) && num(o.max) && num(o.step) && num(o.default) && o.step > 0 && o.min <= o.default && o.default <= o.max
}

export function fmtDv(ms: number): string {
  if (!Number.isFinite(ms)) return '—'
  if (Math.abs(ms) >= 1000) return `${(ms / 1000).toFixed(2)} km/s`
  if (Math.abs(ms) >= 100) return `${Math.round(ms)} m/s`
  return `${ms.toFixed(1)} m/s`
}

export function fmtTime(s: number): string {
  if (!Number.isFinite(s)) return '—'
  if (s >= 2 * DAY) return `${(s / DAY).toFixed(1)} d`
  if (s >= 3_600) return `${(s / 3_600).toFixed(1)} h`
  if (s >= 60) return `${Math.round(s / 60)} min`
  return `${Math.max(0, Math.round(s))} s`
}

export function fmtKm(m: number, digits = 0): string {
  if (!Number.isFinite(m)) return '—'
  return `${(m / 1000).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })} km`
}

/** A circle of radius r in the plane spanned by unit p and q (view units), xyz triples. */
export function ringIn(r: number, p: Readonly<Vec3>, q: Readonly<Vec3>, n = 192): Float32Array {
  const a = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    const c = Math.cos((2 * Math.PI * i) / n), s = Math.sin((2 * Math.PI * i) / n)
    for (let j = 0; j < 3; j++) a[3 * i + j] = r * (c * p[j]! + s * q[j]!)
  }
  return a
}

/** A conic sampled from (r, v) over dt (s), xyz triples in view units of k metres. */
export function conicXyz(r: Readonly<Vec3>, v: Readonly<Vec3>, dt: number, mu: number, k: number, n = 160): Float32Array {
  const out = new Float32Array(3 * (n + 1))
  const rr: Vec3 = [0, 0, 0], vv: Vec3 = [0, 0, 0]
  for (let i = 0; i <= n; i++) {
    if (i === 0) {
      rr[0] = r[0]; rr[1] = r[1]; rr[2] = r[2]
    } else if (!propagateConic(r, v, (dt * i) / n, mu, rr, vv)) break
    out[3 * i] = rr[0] / k
    out[3 * i + 1] = rr[1] / k
    out[3 * i + 2] = rr[2] / k
  }
  return out
}

/** The flown path: a point every `every` seconds, thinned when it grows long. */
export class Trail {
  private readonly pts: number[] = []
  private next = -Infinity
  constructor(private readonly every: number, private readonly max = 1_500) {}
  add(t: number, r: Readonly<Vec3>, k: number, origin: Readonly<Vec3> = [0, 0, 0]) {
    if (t < this.next) return
    this.next = t + this.every
    this.pts.push((r[0] - origin[0]) / k, (r[1] - origin[1]) / k, (r[2] - origin[2]) / k)
    if (this.pts.length > this.max * 3) {
      const half = Math.floor(this.pts.length / 6) * 3
      const old = this.pts.splice(0, half)
      const thin: number[] = []
      for (let i = 0; i < old.length; i += 6) thin.push(old[i]!, old[i + 1]!, old[i + 2]!)
      this.pts.unshift(...thin)
    }
  }
  clear() {
    this.pts.length = 0
    this.next = -Infinity
  }
  array(): Float32Array {
    return Float32Array.from(this.pts)
  }
}

/**
 * A burn flown to a fixed target velocity (inertial): turn to the velocity
 * to go, light, throttle down over the last two seconds' worth, cut when it
 * is delivered (or when it starts to grow: passed, or out of propellant).
 */
export class VgoBurn {
  target: Vec3
  private last = Infinity
  private dir: Vec3 | null = null
  lit = false
  done = false
  /** Δv this burn spent, m/s (from the sim's own tally). */
  dv = 0
  private dv0 = 0
  t0 = NaN
  t1 = NaN
  /** `retarget`: the target velocity where the craft is now (an orbit burn turning with the orbit); absent: fixed. */
  constructor(target: Readonly<Vec3>, readonly stage: StageId, private readonly cutMs = 0.02, private readonly retarget: (() => Vec3) | null = null) {
    this.target = [target[0], target[1], target[2]]
  }

  vgo(sim: Simulation): Vec3 {
    if (this.retarget && !this.done) this.target = this.retarget()
    return sub3(this.target, sim.state.v)
  }

  /** The stage this burn flies on has nothing left it can use. */
  static dry(sim: Simulation, stage: StageId): boolean {
    const st = sim.state.stages[stage]
    return !st.attached || st.fuel <= sim.residual(stage) + 1e-6
  }

  /** Full-thrust acceleration of the burning stage now, m/s². */
  static accel(sim: Simulation, stage: StageId): number {
    const spec = sim.stageSpec(stage)
    return spec ? spec.thrustVac / sim.mass() : 0
  }

  /** Seconds the burn lasts at full thrust (rocket equation on the stage's own Isp). */
  static duration(sim: Simulation, stage: StageId, dv: number): number {
    const spec = sim.stageSpec(stage)
    if (!spec || !(spec.mdot > 0)) return 0
    const ve = spec.engine.ispVac * G0
    return (sim.mass() / spec.mdot) * (1 - Math.exp(-dv / ve))
  }

  /** One step: returns true once the burn is over. `aimed` lets the caller hold the light until the turn is done. */
  step(sim: Simulation, dt: number, aim: (d: Vec3) => void): boolean {
    const s = sim.state
    if (this.done) return true
    const v = this.vgo(sim)
    const L = len3(v)
    if (L > 1e-9) aim(normalize3(v))
    if (!this.lit) {
      if (L < this.cutMs * 10) return this.finish(sim)
      const axis = sim.axis()
      if (dot3(axis, normalize3(v)) < Math.cos(1.5 * (Math.PI / 180))) {
        sim.setThrottle(0)
        return false
      }
      this.lit = true
      this.dir = normalize3(v)
      this.dv0 = s.dvSpent
      this.t0 = s.t
      if (!s.stages[this.stage].ignited) sim.ignite()
    }
    const aT = VgoBurn.accel(sim, this.stage)
    const through = this.dir !== null && dot3(v, this.dir) <= 0
    const st = s.stages[this.stage]
    if (L < this.cutMs || through || L > this.last + aT * dt + 0.05 || !st.attached || st.fuel <= sim.residual(this.stage) + 1e-6) return this.finish(sim)
    this.last = L
    const tail = aT * 2
    sim.setThrottle(Math.min(1, Math.max(0.01, Math.min(L / Math.max(1e-9, tail), L / Math.max(1e-9, aT * dt)))))
    return false
  }

  private finish(sim: Simulation): boolean {
    sim.setThrottle(0)
    this.done = true
    this.dv = sim.state.dvSpent - this.dv0
    this.t1 = sim.state.t
    return true
  }
}
