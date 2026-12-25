/**
 * Act XIII · 13.1 Delivery Run. Stage 2 coasts in a circular parking orbit
 * with what is left in its tank, a dispenser of N smallsats on top. The
 * player releases them one at a time (J); between releases the guidance
 * flies the phasing loop of Act III: a prograde burn onto an orbit of period
 * T₀(1 + 1/(N k)), k revolutions on it (the stage falls 360°/N behind the
 * smallsat it left), and a retrograde burn back onto the parking orbit, in
 * the next slot. The smallsats have no engines: where they are released is
 * where they stay. Every burn is a Stage 2 relight on the full fluid model
 * (ullage first, the residual unusable).
 */
import { propagateConic, timeFromPeriapsis } from '@/sim/conics'
import { MU, R_EARTH } from '@/sim/constants'
import { elementsFromState, stateFromElements } from '@/sim/orbit'
import { PAYLOADS } from '@/sim/parts'
import type { PilotInput, SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { cross3, dot3, len3, normalize3, scale3, type Vec3 } from '@/sim/vec3'
import type { FieldFail, FieldFlight, FieldFlown, FieldHud, FieldMetric, FieldPreview, FieldRow, FieldScene, FieldSetup } from './fieldFlight'
import type { KeplerCard } from './kepler'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import type { GoalCheck } from './mission'
import { conicXyz, fmtDv, fmtKm, fmtTime, knobValue, ringIn, Trail, validKnob, VgoBurn, type TourKnob } from './tourCommon'

/** 13.1 goal: every smallsat in its slot (evenly spaced along the parking orbit), checked after a watch. */
export interface SlotsGoal {
  type: 'slots'
  /** ★★★: the worst slot error under this, deg. */
  slotTolDeg: number
  /** Beyond this a smallsat is in the wrong slot, deg. */
  failDeg: number
  /** Most semi-major axis off the parking orbit, km. */
  altTolKm: number
  /** Orbits watched after the last release. */
  watchOrbits: number
}

export interface DeliverySpec {
  kind: 'delivery'
  /** Revolutions on the phasing orbit per slot. */
  choice: TourKnob
}

/** Seconds after a release before the stage burns (separation clearance). */
const SEP_S = 120
/** Seconds the stage starts turning before a burn. */
const TURN_LEAD_S = 90
const UNIT = 1e6

export function validateDelivery(l: LevelMeta, s: DeliverySpec, fail: (why: string) => never): void {
  const g = l.goal as SlotsGoal
  if (g.type !== 'slots') fail('a delivery run has a slots goal')
  if (![g.slotTolDeg, g.failDeg, g.altTolKm, g.watchOrbits].every((x) => typeof x === 'number' && x > 0)) fail('slots goal numbers')
  if (!validKnob(s.choice) || s.choice.min < 1) fail('delivery choice (revolutions per slot)')
  if (!l.build?.deliveries.includes('dispenser')) fail('a delivery run flies a dispenser')
  if (!l.start) fail('a delivery run starts in its parking orbit')
}

/** The phasing loop: per slot, the burn up and the burn back (m/s each), the loop's period and apogee. */
export function phasingLoop(a0: number, n: number, k: number, mu = MU) {
  const T0 = 2 * Math.PI * Math.sqrt((a0 * a0 * a0) / mu)
  const T = T0 * (1 + 1 / (n * k))
  const a = Math.cbrt(mu * (T / (2 * Math.PI)) ** 2)
  const vc = Math.sqrt(mu / a0)
  const vp = Math.sqrt(mu * (2 / a0 - 1 / a))
  return { T0, T, a, ra: 2 * a - a0, dv: vp - vc }
}

/** The dispenser the Need and the preview assume when the build is not at hand (the builder's default). */
const DEFAULT_COUNT = 3

export function deliverySetup(level: LevelMeta, spec: DeliverySpec, plan: FlightPlanChoice): FieldSetup {
  // Circular, at the ascending node (levels.ts startState; not imported: levels.ts loads this file).
  const st = level.start!
  const { r, v } = stateFromElements(R_EARTH + st.altitudeKm * 1000, 0, (st.inclinationDeg * Math.PI) / 180, ((st.raanDeg ?? 0) * Math.PI) / 180, 0, 0, MU)
  const k = knobValue(spec.choice, plan.tour)
  return { sim: {}, r, v, keep: 'stage2', create: (sim) => new DeliveryFlight(level, sim, k) }
}

/** Δv the plan needs for n smallsats: two burns per slot after the first. */
function planDv(level: LevelMeta, n: number, k: number): number {
  const a0 = R_EARTH + level.start!.altitudeKm * 1000
  return Math.max(0, n - 1) * 2 * phasingLoop(a0, n, k).dv
}

export function deliveryNeed(level: LevelMeta, spec: DeliverySpec, plan: FlightPlanChoice, n = DEFAULT_COUNT): Need {
  const k = knobValue(spec.choice, plan.tour)
  const ideal = planDv(level, n, k)
  const loss = level.lossAllowanceKmS * 1000
  return { kind: 'phasing', ideal, losses: loss, spin: 0, total: ideal + loss }
}

export function deliveryPreview(level: LevelMeta, spec: DeliverySpec, plan: FlightPlanChoice, count?: number): FieldPreview {
  const n = count ?? DEFAULT_COUNT
  const k = knobValue(spec.choice, plan.tour)
  const a0 = R_EARTH + level.start!.altitudeKm * 1000
  const p = phasingLoop(a0, n, k)
  const days = ((n - 1) * k * p.T + SEP_S * n) / 86_400
  const ex = (p.ra / R_EARTH) * 1.1
  const path = new Float32Array(2 * 161)
  for (let i = 0; i <= 160; i++) {
    const E = (2 * Math.PI * i) / 160
    const e = (p.ra - a0) / (p.ra + a0)
    path[2 * i] = (p.a * (Math.cos(E) - e)) / R_EARTH
    path[2 * i + 1] = (p.a * Math.sqrt(1 - e * e) * Math.sin(E)) / R_EARTH
  }
  return {
    title: `${n} smallsats, ${(360 / n).toFixed(0)}° apart`,
    rows: [
      { label: 'Phasing orbit', value: `T₀ + T₀/(${n}·${k}) = ${(p.T / 60).toFixed(1)} min · apogee ${fmtKm(p.ra - R_EARTH)}`, ok: null },
      { label: 'Per slot', value: `${fmtDv(p.dv)} up, ${fmtDv(p.dv)} back · ${k} revolutions`, ok: null },
      ...([2, 3, 4] as const).map((m) => ({ label: `Plan Δv · ${m} smallsats`, value: `${fmtDv(planDv(level, m, k))} (${m - 1} slot${m > 2 ? 's' : ''})`, ok: null })),
      { label: 'Time', value: `${days.toFixed(1)} d (${n} smallsats)`, ok: null },
    ],
    ok: true,
    needMs: planDv(level, n, k) + level.lossAllowanceKmS * 1000,
    note: 'Fewer revolutions on the phasing orbit: a deeper loop and more Δv per slot. Stage 2 flies on what is left in its tank, less the residual it cannot use.',
    plot: {
      extent: ex,
      cx: 0,
      bodies: [{ name: 'Earth', x: 0, y: 0, r: 1, color: '#3B82F6' }],
      points: Array.from({ length: n }, (_, i) => ({ name: `S${i + 1}`, x: (a0 / R_EARTH) * Math.cos((-2 * Math.PI * i) / n), y: (a0 / R_EARTH) * Math.sin((-2 * Math.PI * i) / n) })),
      path,
      zvc: null,
      rings: [{ r: a0 / R_EARTH, color: '#38BDF8', dash: false }],
    },
  }
}

interface Sat {
  r: Vec3
  v: Vec3
  t: number
}

type Phase = 'release' | 'up' | 'loop' | 'back' | 'watch' | 'done'

export class DeliveryFlight implements FieldFlight {
  readonly level = 'XIII' as const
  readonly n: number
  readonly k: number
  readonly a0: number
  readonly T0: number
  readonly loop: ReturnType<typeof phasingLoop>
  readonly sats: Sat[] = []
  readonly burns: VgoBurn[] = []
  phase: Phase = 'release'
  private burn: VgoBurn | null = null
  private burnAt = Infinity
  private result: { outcome: 'success' | 'fail'; reason: FieldFail | null } | null = null
  private watchEnd = Infinity
  private worst = NaN
  private readonly trail = new Trail(30, 900)
  private readonly guides: FieldScene['guides']
  private readonly h0: Vec3
  private readonly p0: Vec3
  private readonly q0: Vec3
  private version = 0

  constructor(readonly lvl: LevelMeta, readonly sim: Simulation, k: number) {
    const s = sim.state
    this.n = sim.spec.config.dispenser?.count ?? 0
    this.k = k
    this.a0 = len3(s.r)
    this.loop = phasingLoop(this.a0, Math.max(1, this.n), k)
    this.T0 = this.loop.T0
    this.h0 = normalize3(cross3(s.r, s.v))
    this.p0 = normalize3(s.r)
    this.q0 = normalize3(cross3(this.h0, this.p0))
    sim.setThrottle(0)
    this.guides = [{ name: 'Parking orbit', color: '#38BDF8', points: ringIn(this.a0 / UNIT, this.p0, this.q0), closed: true }]
  }

  get goal(): SlotsGoal {
    return this.lvl.goal as SlotsGoal
  }

  /** The smallsat i at time t (Kepler, no engine). */
  satAt(i: number, t: number): { r: Vec3; v: Vec3 } {
    const sat = this.sats[i]!
    const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
    propagateConic(sat.r, sat.v, t - sat.t, MU, r, v)
    return { r, v }
  }

  /** Signed slot error of smallsat i at t, deg (its phase behind smallsat 1, less i·360°/N). */
  slotError(i: number, t: number): number {
    if (i === 0) return 0
    const a = this.satAt(0, t).r, b = this.satAt(i, t).r
    const phi = Math.atan2(dot3(this.h0, cross3(a, b)), dot3(a, b)) / (Math.PI / 180)
    let e = phi + (i * 360) / this.n
    e = ((((e + 180) % 360) + 360) % 360) - 180
    return e
  }

  /** Semi-major axis of smallsat i off the parking orbit, m. */
  heightError(i: number): number {
    const sat = this.sats[i]!
    return elementsFromState(sat.r, sat.v, MU).a - this.a0
  }

  release(): boolean {
    const sim = this.sim
    const s = sim.state
    if (this.result || this.sats.length >= this.n || this.burn?.lit || s.crashed) return false
    if (!sim.releasePayloadMass(PAYLOADS.smallsat.mass)) return false
    const i = this.sats.length
    this.sats.push({ r: [s.r[0], s.r[1], s.r[2]], v: [s.v[0], s.v[1], s.v[2]], t: s.t })
    sim.mark('payload-sep', { stage: 's2' })
    const g = this.goal
    const el = elementsFromState(s.r, s.v, MU)
    const off = Math.abs(this.slotError(i, s.t))
    if (off > g.failDeg || Math.abs(el.a - this.a0) > g.altTolKm * 1000) {
      this.result = { outcome: 'fail', reason: 'slot' }
      return true
    }
    if (this.burn && !this.burn.lit) this.burn = null
    if (this.sats.length < this.n) {
      this.phase = 'up'
      this.burnAt = s.t + SEP_S
    } else {
      this.phase = 'watch'
      this.watchEnd = s.t + g.watchOrbits * this.T0
    }
    return true
  }

  private aim = (d: Vec3) => this.sim.setTargetDirection(d)

  /** The target velocity of the burn due now. */
  private targetFor(phase: 'up' | 'back'): Vec3 {
    const s = this.sim.state
    const r = len3(s.r)
    const along = normalize3(cross3(this.h0, s.r))
    // Up: onto the loop (perigee here); back: onto the parking orbit's energy, flying level.
    const a = phase === 'up' ? this.loop.a : this.a0
    const speed = Math.sqrt(MU * Math.max(0, 2 / r - 1 / a))
    return scale3(along, speed)
  }

  beforeStep(dt: number, _input: PilotInput) {
    const sim = this.sim
    const s = sim.state
    if (this.result || s.crashed) {
      sim.setThrottle(0)
      return
    }
    if (this.phase !== 'up' && this.phase !== 'back') return
    if (s.t < this.burnAt - TURN_LEAD_S) return
    s.guided = true
    if (!this.burn) {
      // Turn to the burn as it will be here and now (the target is fixed only when it lights).
      const tgt = this.targetFor(this.phase)
      const vgo: Vec3 = [tgt[0] - s.v[0], tgt[1] - s.v[1], tgt[2] - s.v[2]]
      sim.setTargetDirection(normalize3(vgo))
      sim.setThrottle(0)
      const half = VgoBurn.duration(sim, 's2', len3(vgo)) / 2
      if (s.t < this.burnAt - half) return
      const phase = this.phase
      this.burn = new VgoBurn(tgt, 's2', 0.02, () => this.targetFor(phase))
    }
    if (!this.burn.step(sim, dt, this.aim)) return
    const b = this.burn
    this.burns.push(b)
    this.burn = null
    const short = len3(b.vgo(sim)) > 1 && VgoBurn.dry(sim, 's2')
    if (short) {
      this.result = { outcome: 'fail', reason: 'fuel' }
      return
    }
    if (this.phase === 'up') {
      // k perigee passes on: back where the loop began, the stage 360°/N behind.
      const el = elementsFromState(s.r, s.v, MU)
      const since = timeFromPeriapsis(el.nu, el.a, el.e, MU)
      const T = 2 * Math.PI * Math.sqrt((el.a * el.a * el.a) / MU)
      this.phase = 'loop'
      this.burnAt = s.t - since + this.k * T
      this.guides[1] = { name: 'Phasing orbit', color: '#94A3B8', points: conicXyz(s.r, s.v, T, MU, UNIT), closed: true }
      this.version++
    } else {
      this.phase = 'release'
      this.burnAt = Infinity
      this.guides.length = 1
      this.version++
    }
  }

  afterStep() {
    this.watch()
  }

  afterCoast() {
    this.watch()
  }

  private watch() {
    const s = this.sim.state
    this.trail.add(s.t, s.r, UNIT)
    if (this.phase === 'loop' && s.t >= this.burnAt - TURN_LEAD_S - 600) this.phase = 'back'
    if (this.result) return
    if (this.phase === 'watch' && s.t >= this.watchEnd) {
      let worst = 0
      for (let i = 0; i < this.sats.length; i++) worst = Math.max(worst, Math.abs(this.slotError(i, s.t)))
      this.worst = worst
      this.phase = 'done'
      this.result = worst > this.goal.failDeg ? { outcome: 'fail', reason: 'slot' } : { outcome: 'success', reason: null }
    }
  }

  nextEvent(): number {
    if (this.result) return Infinity
    if (this.burn || this.phase === 'up' || this.phase === 'back') return this.burnAt - TURN_LEAD_S
    if (this.phase === 'loop') return this.burnAt - TURN_LEAD_S - 600
    if (this.phase === 'watch') return this.watchEnd
    return Infinity
  }

  maxWarp(w: number): number {
    if (this.burn) return Math.min(w, 1)
    return w
  }

  checkGoal(): GoalCheck {
    return { met: this.result?.outcome === 'success' }
  }

  verdict() {
    return this.result
  }

  dvToGoal(): number {
    if (this.result || this.n < 2) return 0
    // Two burns per slot after the first, each about the loop's Δv.
    return Math.max(0, 2 * (this.n - 1) - this.burns.length) * this.loop.dv
  }

  precision(): Partial<Record<FieldMetric, number>> {
    return Number.isFinite(this.worst) ? { slotErrorDeg: this.worst } : {}
  }

  flown(): FieldFlown {
    const s = this.sim.state
    const rows: FieldRow[] = []
    for (let i = 0; i < this.sats.length; i++) {
      rows.push({ label: `Smallsat ${i + 1}`, value: `${this.slotError(i, s.t) >= 0 ? '+' : ''}${this.slotError(i, s.t).toFixed(2)}° · a ${(this.heightError(i) / 1000).toFixed(2)} km`, ok: Math.abs(this.slotError(i, s.t)) <= this.goal.slotTolDeg })
    }
    const up = this.burns.length
    rows.push({ label: 'Stage 2 burns', value: `${up} · ${fmtDv(this.burns.reduce((x, b) => x + b.dv, 0))}`, ok: null })
    rows.push({ label: 'Phasing orbit', value: `${(this.loop.T / 60).toFixed(1)} min · ${this.k} revolutions per slot`, ok: null })
    rows.push({ label: 'Mission time', value: fmtTime(s.t), ok: null })
    return { rows, dvSpent: s.dvSpent }
  }

  hud(): FieldHud {
    const sim = this.sim
    const s = sim.state
    const rows: FieldRow[] = []
    const g = this.goal
    rows.push({ label: 'Smallsats released', value: `${this.sats.length} of ${this.n} · slots ${(360 / Math.max(1, this.n)).toFixed(0)}° apart`, ok: null })
    for (let i = 0; i < this.sats.length; i++) {
      const e = this.slotError(i, s.t)
      rows.push({ label: `Smallsat ${i + 1} off its slot`, value: `${e >= 0 ? '+' : ''}${e.toFixed(2)}° · a ${(this.heightError(i) / 1000).toFixed(2)} km`, ok: Math.abs(e) <= g.slotTolDeg })
    }
    // The phasing orbit while a smallsat is still aboard (the card keeps to six rows with four).
    if (this.sats.length < this.n) rows.push({ label: 'Phasing orbit', value: `${(this.loop.T / 60).toFixed(1)} min (T₀ ${(this.T0 / 60).toFixed(1)}) · apogee ${fmtKm(this.loop.ra - R_EARTH)}`, ok: null })
    const st = s.stages.s2
    const usable = Math.max(0, st.fuel - sim.residual('s2'))
    rows.push({ label: 'Stage 2 usable · residual', value: `${Math.round(usable).toLocaleString('en-US')} kg · ${Math.round(sim.residual('s2'))} kg · ${fmtDv(sim.remainingDeltaV().total)}`, ok: usable > 0 })
    const next = this.sats.length
    const status = this.result
      ? this.result.outcome === 'success' ? 'Every smallsat in its slot' : 'Goal lost'
      : this.burn?.lit ? `${this.phase === 'up' ? 'Raising to the phasing orbit' : 'Back onto the parking orbit'}`
      : this.phase === 'release' ? `In slot ${next + 1}: release smallsat ${next + 1} (J)`
      : this.phase === 'up' ? `Phasing burn in ${fmtTime(this.burnAt - s.t)}`
      : this.phase === 'loop' || this.phase === 'back' ? `Phasing: back onto the parking orbit in ${fmtTime(this.burnAt - s.t)}`
      : this.phase === 'watch' ? `Watching the slots: ${fmtTime(this.watchEnd - s.t)}` : 'Done'
    const progress = this.n > 0 ? this.sats.length / this.n : null
    return { level: 'XIII', kind: 'delivery', status, rows, progress, distance: { label: 'Altitude', m: sim.altitude }, fiction: false }
  }

  scene(): FieldScene {
    const s = this.sim.state
    const k = 1 / UNIT
    // One point per slot from the start (the scene makes its labels once): a smallsat once released,
    // before that the place its slot has now, i·360°/N behind smallsat 1 (or behind the craft).
    const ref = this.sats.length ? this.satAt(0, s.t).r : s.r
    const u = normalize3(ref)
    const w = cross3(this.h0, u)
    const points = Array.from({ length: this.n }, (_, i) => {
      const th = (-2 * Math.PI * i) / this.n
      const r: Vec3 = i < this.sats.length ? this.satAt(i, s.t).r : [0, 1, 2].map((j) => this.a0 * (Math.cos(th) * u[j]! + Math.sin(th) * w[j]!)) as Vec3
      return { name: `Slot ${i + 1}`, p: [r[0] * k, r[1] * k, r[2] * k] as Vec3 }
    })
    const r0 = this.a0 * k
    return {
      unitM: UNIT,
      frame: 'inertial',
      bodies: [{ name: 'Earth', p: [0, 0, 0], radius: R_EARTH * k, color: '#3B82F6', look: 'earth' }],
      points,
      craft: [s.r[0] * k, s.r[1] * k, s.r[2] * k],
      trail: this.trail.array(),
      zvc: null,
      guides: this.guides,
      arrow: null,
      version: this.version,
      // Orbit as the Earth view frames it (1.3e7 m half height): the phasing loop clear of the HUD cards.
      stops: [2000 * k, 0.15, Math.max(1.3e7 * k, 1.2 * r0), 2.2 * (this.loop.ra * k), 8 * (this.loop.ra * k)],
      startStop: 2,
    }
  }

  card(type: SimEventType, _ev: SimEvent, n: number): KeplerCard | null {
    if (type !== 'payload-sep') return null
    const p = this.loop
    return {
      type,
      title: n <= 1 ? 'Smallsat 1 sets the first slot' : `Smallsat ${n} in slot ${n}`,
      text: `The smallsats have no engines: each stays on the orbit it was released on. Between releases Stage 2 climbs onto an orbit ${(p.T - p.T0).toFixed(0)} s longer, flies it ${this.k} times and comes back down where it started — ${(360 / this.n).toFixed(0)}° behind the last smallsat.`,
      equation: `T = T₀(1 + 1/(N·k)) = ${(p.T0 / 60).toFixed(2)} × (1 + 1/(${this.n}·${this.k})) = ${(p.T / 60).toFixed(2)} min · Δv ${fmtDv(p.dv)} each way`,
      more: 'Act III phasing: a longer period falls behind, a shorter one catches up. After k revolutions the phase has moved k·360°·(T − T₀)/T = 360°/N.',
    }
  }
}
