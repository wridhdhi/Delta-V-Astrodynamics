/**
 * Act X · 10.1 Heavy World: a launch from Gravis, a 1.4 g world (2.10 M⊕,
 * 1.224 R⊕; sim/heavyWorld.ts). The level flies on the real sim about the
 * body 'gravis'; this file is its ascent guidance, its goal and verdict, and
 * the Design view's numbers (TWR at the local g, Δv, the planar ascent
 * model's preview).
 *
 * Guidance is heavyWorld's flyAscent law on the sim's own vehicle: straight
 * up to 60 m/s, a pitch kick east, a gravity turn on the air-relative
 * velocity through the boosters and Stage 1, then Stage 2 holds the
 * vertical speed toward zero (pitch from the radial balance
 * a_T sin p = μ/r² − v_t²/r − v_r/τ, capped) and cuts off once the
 * periapsis clears the goal. The kick and the cap come from the model's
 * best on a grid for the stack the player built.
 *
 * Act XII · 45 Backwards World flies the same law from Widdershins, a world
 * that spins backwards, to the east or the west (HeavyChoice): the planar
 * model flies east, and a west launch on spin ω is an east launch on −ω.
 */
import { BODIES, type BodyId } from '@/sim/bodies'
import { G0 } from '@/sim/constants'
import { ascentVehicle, bestAscent, GRAVIS_25, HEAVY_WORLD, liftoffTwrOn, type AscentResult, type WorldBody } from '@/sim/heavyWorld'
import { WIDDERSHINS } from '@/sim/otherSunsBodies'
import type { Simulation } from '@/sim/simulation'
import { cross3, dot3, len3, normalize3, type Vec3 } from '@/sim/vec3'
import { buildVehicle, deltaVBudget, stackFromSpec, type VehicleConfig } from '@/sim/vehicle'

/** 10.1: a closed orbit about the body with the periapsis at least this high. */
export interface HeavyGoal {
  type: 'heavy'
  periapsisMinKm: number
  /** 45: the planner offers a launch to the east or the west (default east). */
  chooseDirection?: boolean
}

export type LaunchDir = 'east' | 'west'

/** 45: the launch heading off the equator (default east). */
export interface HeavyChoice {
  launchDir?: LaunchDir
}

/** The worlds a heavy-goal level flies from, by body (sim/heavyWorld.ts data). */
const WORLDS: Partial<Record<BodyId, WorldBody>> = { gravis: HEAVY_WORLD, widdershins: WIDDERSHINS }

export interface HeavyOpts {
  world: WorldBody
  dir: LaunchDir
}

/** The world and heading of a heavy-goal level for the player's plan. */
export function heavyOpts(level: { body?: BodyId }, plan: HeavyChoice = {}): HeavyOpts {
  return { world: (level.body && WORLDS[level.body]) || HEAVY_WORLD, dir: plan.launchDir ?? 'east' }
}

const DEFAULT_OPTS: HeavyOpts = { world: HEAVY_WORLD, dir: 'east' }

/** The world as the planar model flies it (always east): a west launch on spin ω is an east launch on −ω. */
const asFlown = (o: HeavyOpts): WorldBody => (o.dir === 'west' ? { ...o.world, rotationRate: -o.world.rotationRate } : o.world)

/** The pad's speed along the heading, m/s: + the ground helps, − it must be cancelled first. */
export const padAlong = (o: HeavyOpts): number => (o.dir === 'west' ? -1 : 1) * o.world.rotationRate * o.world.radius

const dirSign = (d: LaunchDir) => (d === 'west' ? -1 : 1)

/**
 * 45: the inclination a launch to the west aims at (180°: retrograde about the frame's z), so the
 * sim's reference heading starts west on the pad and its yaw stays near 0 through the pitch-over
 * (null: not a heavy-goal level flown west).
 */
export function heavyInclinationDeg(level: { goal: { type: string } }, plan: HeavyChoice = {}): number | null {
  return isHeavyGoal(level.goal) && plan.launchDir === 'west' ? 180 : null
}

export function isHeavyGoal(g: { type: string }): g is HeavyGoal {
  return g.type === 'heavy'
}

/** Seconds on the pad with the engines lit and no climb before it counts as no liftoff. */
const NO_LIFTOFF_S = 4
/** Stage 2's vertical-speed hold, s (heavyWorld's default). */
const HOLD_TAU = 40
/**
 * Stage 2 pitch floor, as sin p: never below the horizon (heavyWorld's model
 * allows −0.5; on the sim, pitching down to null a lofted climb costs more in
 * steering than it saves). Kicks are searched up to 19°: past about 20° the
 * stack breaks up at max q in Gravis's dense low air (aero loads the planar
 * model does not have).
 */
export const HEAVY_GUIDANCE = { minPitchSin: 0, kicksDeg: [3, 5, 8, 11, 14, 17, 19], pitchSins: [0.2, 0.4], maxQ: 2_000 }
/** Air-relative speed the pitch kick starts at, m/s. */
const KICK_SPEED = 60

export type HeavyFail = 'no-liftoff' | 'fell-back' | 'against-spin'

export interface HeavyNumbers {
  heavy: number
  boosters: number
  /** Liftoff thrust-to-weight at Gravis's surface (local g, less the spin), and on Earth for comparison. */
  twr: number
  twrEarth: number
  /** Vacuum Δv of the stack (rocket equation per stage), m/s. */
  dv: number
  /** The planar ascent model's best run for this stack: its kick, deg, Stage 2 pitch cap, and what it reaches. */
  model: AscentResult & { kickDeg: number; maxPitchSin: number }
  /** The same stack on the 2.5 g world (the cautionary case). */
  heavier: AscentResult & { kickDeg: number; maxPitchSin: number }
  /** Circular speed at the goal's periapsis, m/s. */
  circular: number
  /** Surface gravity, m/s². */
  g: number
  /** The world's name, the heading, and the pad's speed along it (m/s, + with the spin). */
  world: string
  dir: LaunchDir
  padAlong: number
}

const CACHE = new Map<string, HeavyNumbers>()

/** The stack's numbers on the level's world and heading (cached per stack). */
export function heavyNumbers(config: VehicleConfig, goalPeKm = 120, opts: HeavyOpts = DEFAULT_OPTS): HeavyNumbers {
  const key = JSON.stringify([config.s1, config.s2, config.boosterCount, config.boosterKind ?? 'standard', config.heavyBoosters ?? 0, config.payloadId, goalPeKm, opts.world.id, opts.dir])
  const hit = CACHE.get(key)
  if (hit) return hit
  const spec = buildVehicle(config)
  const v = ascentVehicle(spec)
  const target = goalPeKm * 1000
  const W = opts.world
  const model = bestAscent(asFlown(opts), v, HEAVY_GUIDANCE.kicksDeg, HEAVY_GUIDANCE.pitchSins, { targetPeriapsis: target })
  const heavier = bestAscent(GRAVIS_25, v, [0.5, 2, 6], [0.4, 1], { targetPeriapsis: GRAVIS_25.atmosphere!.top + 20_000 })
  const earthLike = { ...W, surfaceGravity: G0, rotationRate: BODIES.earth.rotationRate, radius: BODIES.earth.radius }
  const out: HeavyNumbers = {
    heavy: config.heavyBoosters ?? 0,
    boosters: (config.heavyBoosters ?? 0) > 0 ? 0 : config.boosterCount,
    twr: liftoffTwrOn(v, W),
    twrEarth: liftoffTwrOn(v, earthLike),
    dv: deltaVBudget(stackFromSpec(spec)).total,
    model,
    heavier,
    circular: Math.sqrt(W.mu / (W.radius + target)),
    g: W.surfaceGravity,
    world: W.name,
    dir: opts.dir,
    padAlong: padAlong(opts),
  }
  CACHE.set(key, out)
  return out
}

/** What the debrief reads. */
export interface HeavyFlown {
  twr: number
  liftoff: boolean
  maxAltitude: number
  /** Stage 2 propellant left at the end, kg. */
  s2Left: number
  peAlt: number
  apAlt: number
  /** Speed at the end and the circular speed there, m/s. */
  speed: number
  circular: number
  /** Vacuum Δv of the stack and the Δv spent, m/s. */
  dv: number
  dvSpent: number
  losses: { gravity: number; drag: number; steering: number }
  heavy: number
  /** The ascent model's preview for the same stack. */
  modelS2Left: number | null
}

/**
 * The 10.1 flight: guidance on the real sim, the goal and the verdict. The
 * session calls beforeStep after the autopilot (which stages), so the
 * steering and throttle here are the ones flown.
 */
export class HeavyFlight {
  readonly numbers: HeavyNumbers
  private kicked = false
  private cut = false
  private ignitedAt: number | null = null
  private maxAlt = 0
  private result: { outcome: 'success' | 'fail'; reason: HeavyFail | null } | null = null
  /** The pilot took the stick: the guidance lets go. */
  manual = false

  /** +1 east, −1 west: the side the kick and Stage 2 lean to. */
  private readonly side: number

  constructor(readonly goal: HeavyGoal, readonly sim: Simulation, config: VehicleConfig, readonly opts: HeavyOpts = DEFAULT_OPTS) {
    this.numbers = heavyNumbers(config, goal.periapsisMinKm, opts)
    this.side = dirSign(opts.dir)
  }

  private get targetPe() {
    return this.goal.periapsisMinKm * 1000
  }

  beforeStep() {
    const sim = this.sim
    const s = sim.state
    const st = s.stages
    if (this.ignitedAt === null && (st.s1.ignited || st.boosters.ignited)) this.ignitedAt = s.t
    if (this.result || this.manual || this.ignitedAt === null || s.landed && !this.liftedOff()) {
      if (this.ignitedAt !== null && !this.manual && !this.cut) sim.setThrottle(1)
      return
    }
    if (this.cut) {
      sim.setThrottle(0)
      return
    }
    const up = normalize3([s.r[0], s.r[1], s.r[2]])
    const r = len3(s.r)
    const mu = sim.env.mu
    const s2On = !st.s1.attached && st.s2.attached
    // Stage 2 lit low in thick air (a stack too weak to climb out): along the air-relative velocity, so the loads stay inside the structure's.
    if (s2On && sim.dynamicPressure() > HEAVY_GUIDANCE.maxQ) {
      const va = sim.relativeVelocity()
      if (len3(va) > 1) sim.setTargetDirection(normalize3([va[0], va[1], va[2]]))
      sim.setThrottle(1)
      return
    }
    if (s2On) {
      const el = sim.elements()
      if (el.e < 1 && el.peAlt >= this.targetPe) {
        this.cut = true
        sim.setThrottle(0)
        return
      }
      // Stage 2: hold the vertical speed toward zero (heavyWorld's law), pitched from the local horizontal along the orbit.
      const vr = dot3(s.v, up)
      const hv: Vec3 = [s.v[0] - vr * up[0], s.v[1] - vr * up[1], s.v[2] - vr * up[2]]
      const vt = len3(hv)
      const east = vt > 1 ? normalize3(hv) : normalize3(cross3([0, 0, this.side], up))
      const spec = sim.stageSpec('s2')
      const aT = spec ? spec.thrustVac / sim.mass() : 1
      const need = mu / (r * r) - (vt * vt) / r - vr / HOLD_TAU
      const sp = Math.max(HEAVY_GUIDANCE.minPitchSin, Math.min(this.numbers.model.maxPitchSin, need / aT))
      const cp = Math.sqrt(1 - sp * sp)
      sim.setTargetDirection([sp * up[0] + cp * east[0], sp * up[1] + cp * east[1], sp * up[2] + cp * east[2]])
      sim.setThrottle(1)
      return
    }
    // Boosters and Stage 1: up, the kick, then along the air-relative velocity.
    const va = sim.relativeVelocity()
    const speed = len3(va)
    const eastDir = normalize3(cross3([0, 0, this.side], up))
    if (speed < KICK_SPEED && !this.kicked) {
      sim.setTargetDirection(up)
    } else {
      const kick = (this.numbers.model.kickDeg * Math.PI) / 180
      const fromVertical = Math.acos(Math.max(-1, Math.min(1, dot3(va, up) / Math.max(speed, 1e-9))))
      if (!this.kicked && fromVertical < kick) {
        const c = Math.cos(kick), sn = Math.sin(kick)
        sim.setTargetDirection([c * up[0] + sn * eastDir[0], c * up[1] + sn * eastDir[1], c * up[2] + sn * eastDir[2]])
      } else {
        this.kicked = true
        sim.setTargetDirection(normalize3([va[0], va[1], va[2]]))
      }
    }
    sim.setThrottle(1)
  }

  private liftedOff(): boolean {
    return this.sim.state.liftoffT !== null && this.sim.state.liftoffT !== undefined
  }

  afterStep() {
    const sim = this.sim
    const s = sim.state
    if (this.result) return
    this.maxAlt = Math.max(this.maxAlt, sim.altitude)
    if (this.ignitedAt !== null && s.landed && !this.liftedOff() && s.t - this.ignitedAt > NO_LIFTOFF_S) {
      this.result = { outcome: 'fail', reason: 'no-liftoff' }
      return
    }
    if (s.landed) return
    const st = s.stages
    const anyBurning = sim.isBurning('boosters') || sim.isBurning('s1') || sim.isBurning('s2')
    const el = sim.elements()
    // Full-fluid levels: an unusable residual stays in the tank once the engine starves.
    if (!anyBurning && (this.cut || !st.s2.attached || st.s2.fuel <= sim.residual('s2')) && !st.s1.attached) {
      if (el.e < 1 && el.peAlt >= this.targetPe) this.result = { outcome: 'success', reason: null }
      // Short of orbit, launched against the ground's turn (45: east on a world that spins west).
      else this.result = { outcome: 'fail', reason: this.numbers.padAlong < -100 ? 'against-spin' : 'fell-back' }
    }
  }

  afterCoast() {
    this.afterStep()
  }

  maxWarp(w: number): number {
    return w
  }

  nextEvent(): number {
    return Infinity
  }

  verdict() {
    return this.result
  }

  /** Δv still to the goal: circular speed at the periapsis goal less the speed now (crude, ≥ 0), m/s. */
  dvToGoal(): number {
    const s = this.sim.state
    return Math.max(0, this.numbers.circular - len3(s.v))
  }

  /** Stage 2 propellant short of 2 t, kg (0 when ≥ 2 t is left); usable propellant only (full-fluid levels leave a residual). */
  s2ShortKg(minKg = 2000): number {
    return Math.max(0, minKg - this.s2Usable())
  }

  private s2Usable(): number {
    return Math.max(0, this.sim.state.stages.s2.fuel - this.sim.residual('s2'))
  }

  flown(): HeavyFlown {
    const sim = this.sim
    const s = sim.state
    const el = sim.elements()
    const r = len3(s.r)
    return {
      twr: this.numbers.twr,
      liftoff: this.liftedOff(),
      maxAltitude: this.maxAlt,
      s2Left: this.s2Usable(),
      peAlt: el.peAlt,
      apAlt: el.apAlt,
      speed: len3(s.v),
      circular: Math.sqrt(sim.env.mu / r),
      dv: this.numbers.dv,
      dvSpent: s.dvSpent,
      losses: { ...s.losses },
      heavy: this.numbers.heavy,
      modelS2Left: this.numbers.model.outcome === 'orbit' ? this.numbers.model.s2Fuel : null,
    }
  }
}

/** Heavy boosters fly only where a level offers them (hardware 'heavy'); in place of the standard pair. */
export function heavyConfig(out: VehicleConfig, level: { hardware?: string[] }, chosen: VehicleConfig): VehicleConfig {
  const n = chosen.heavyBoosters ?? 0
  if (level.hardware?.includes('heavy') && n > 0) {
    out.heavyBoosters = n
    out.boosterCount = 0
  } else delete out.heavyBoosters
  return out
}

/** Need for 10.1 and 45: the circular speed at the goal's periapsis about the level's world, less the pad's speed along the heading, plus the level's loss allowance; m/s. */
export function heavyNeed(goal: HeavyGoal, loss: number, opts: HeavyOpts = DEFAULT_OPTS) {
  const b = opts.world
  const r = b.radius + goal.periapsisMinKm * 1000
  // Energy to climb there and circle: v² = μ/r + 2μ(1/R − 1/r).
  const ideal = Math.sqrt(b.mu / r + 2 * b.mu * (1 / b.radius - 1 / r))
  // Signed: against the spin it adds to the need.
  const spin = padAlong(opts)
  return { kind: 'orbit' as const, ideal, losses: loss, spin, total: ideal - spin + loss }
}

/** Check a 10.1 level's data. */
export function validateHeavy(l: { goal: { type: string }; body?: string; start?: unknown }, fail: (why: string) => never): void {
  const g = l.goal as HeavyGoal
  if (!(typeof g.periapsisMinKm === 'number' && g.periapsisMinKm > 0)) fail('heavy goal: periapsisMinKm')
  if (g.chooseDirection !== undefined && typeof g.chooseDirection !== 'boolean') fail('heavy goal: chooseDirection')
  if (l.start) fail('a heavy-world level starts on the pad')
  if (!l.body || !(l.body in BODIES)) fail('a heavy-world level names its body')
  if (!(l.body in WORLDS)) fail('a heavy-world level flies from a world heavy.ts knows (WORLDS)')
}
