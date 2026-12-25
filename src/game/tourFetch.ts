/**
 * Act XIII · 13.2 Fetch. The stack is on its descent orbit about the Moon
 * (15 km by the orbiter's height), the orbiter circling above. The delivery
 * the player built decides what can come back:
 *
 * - Lander (the Heron): Act VII's powered descent to the site, the rover
 *   rolls off and brings the sample back to the ascent stage, which lifts
 *   off from the descent stage at the launch window, flies Act VII's
 *   ascent and Lambert intercept, and docks with the orbiter (Act V: in
 *   along the line of sight, slowing with the range).
 * - Tug: a single stage with no legs. It brakes the same way and hovers
 *   20 m up to lower the rover on cables (a sky crane), but nothing that
 *   touches the ground can fly: the sample has no way back up.
 */
import { BODIES } from '@/sim/bodies'
import { DEG } from '@/sim/constants'
import { PAYLOADS } from '@/sim/parts'
import type { PilotInput, SimEvent, SimEventType, Simulation } from '@/sim/simulation'
import { add3, dot3, len3, normalize3, reject3, scale3, sub3, vec3, type Vec3 } from '@/sim/vec3'
import type { FieldFail, FieldFlight, FieldFlown, FieldHud, FieldMetric, FieldPreview, FieldRow, FieldScene, FieldSetup } from './fieldFlight'
import type { KeplerCard } from './kepler'
import { LanderFlight, landerStartState, siteStart, type LanderSpecData } from './lander'
import { brakingTime, explicitAccel, groundRange, lowGate, maxAccel, siteAt, toCommand, BRAKE_HANDOVER_S } from './landerGuidance'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import type { GoalCheck } from './mission'
import { fmtDv, fmtKm, fmtTime, knobValue, ringIn, Trail, validKnob, type TourKnob } from './tourCommon'

/** 13.2 goal: the ascent stage docked with the orbiter, gently, in time; the touchdown near the site. */
export interface FetchGoal {
  type: 'fetch'
  /** Most closing speed at contact, m/s. */
  dockMs: number
  /** Mission time limit, h. */
  withinH: number
  /** Touchdown within this of the site (the sample cache), km. */
  siteKm: number
}

export interface FetchSpec {
  kind: 'fetch'
  orbiter: { name: string }
  /** The descent orbit: periapsis height, ground before the site at periapsis, the start's true anomaly. */
  descent: { periKm: number; periLeadKm: number; startNuDeg: number }
  /** The rover's drive to the cache and back, s. */
  surfaceS: number
  /** The orbiter's lead over the pad at liftoff (the window for the intercept), deg. */
  liftoffLeadDeg: number
  /** The orbiter's lead over the craft at the start, deg. */
  orbiterLeadDeg: number
  /** PDI range, km. */
  choice: TourKnob
}

const BODY = 'moon' as const
const UNIT = 1e5
/** Sky crane: the tug hovers this high to lower the rover. */
const CRANE_M = 20
/** Docking: port contact range, m; the approach slows as range / DOCK_TAU_S between these speeds. */
const DOCK_CONTACT_M = 1
const DOCK_TAU_S = 80
const DOCK_MAX = 1.5
const DOCK_MIN = 0.12
const DOCK_DEADBAND = 0.08

export function validateFetch(l: LevelMeta, s: FetchSpec, fail: (why: string) => never): void {
  const g = l.goal as FetchGoal
  if (g.type !== 'fetch' || ![g.dockMs, g.withinH, g.siteKm].every((x) => typeof x === 'number' && x > 0)) fail('fetch goal')
  if (!l.start) fail('a fetch level starts in orbit about the Moon (start: the orbiter height)')
  const d = s.descent
  if (!d || ![d.periKm, d.periLeadKm, d.startNuDeg].every((x) => typeof x === 'number' && Number.isFinite(x))) fail('fetch descent orbit')
  if (!(s.surfaceS > 0) || !Number.isFinite(s.liftoffLeadDeg) || !Number.isFinite(s.orbiterLeadDeg) || !s.orbiter?.name) fail('fetch numbers')
  if (!validKnob(s.choice)) fail('fetch choice (PDI range)')
  if (!l.build?.payloads.includes('rover')) fail('a fetch level carries the rover')
}

/** Act VII's descent data for this level (the Heron flies it; the tug flies the same orbit). */
function descentSpec(l: LevelMeta, s: FetchSpec): LanderSpecData {
  return {
    kind: 'heron',
    body: BODY,
    descentFill: 1,
    ascentFill: 1,
    start: { type: 'orbit', periKm: s.descent.periKm, apoKm: l.start!.altitudeKm, periLeadKm: s.descent.periLeadKm, startNuDeg: s.descent.startNuDeg },
    choice: { key: 'pdiKm', min: s.choice.min, max: s.choice.max, step: s.choice.step, default: s.choice.default },
  }
}

export function fetchSetup(level: LevelMeta, spec: FetchSpec, plan: FlightPlanChoice): FieldSetup {
  const st = landerStartState(descentSpec(level, spec))!
  const pdiKm = knobValue(spec.choice, plan.tour)
  return { sim: { body: BODY, padLatitudeDeg: 0 }, r: st.r, v: st.v, keep: 'kick', create: (sim) => new FetchFlight(level, spec, sim, pdiKm) }
}

function orbitSpeed(l: LevelMeta) {
  const b = BODIES[BODY]
  const r = b.radius + l.start!.altitudeKm * 1000
  return { r, v: Math.sqrt(b.mu / r), b }
}

export function fetchNeed(level: LevelMeta, spec: FetchSpec): Need {
  const { r, b } = orbitSpeed(level)
  const rp = b.radius + spec.descent.periKm * 1000
  const a = (r + rp) / 2
  // Down from the periapsis speed of the descent orbit, up to the orbiter's height again (impulsive).
  const down = Math.sqrt(b.mu * (2 / rp - 1 / a))
  const up = down + (Math.sqrt(b.mu / r) - Math.sqrt(b.mu * (2 / r - 1 / a)))
  const loss = level.lossAllowanceKmS * 1000
  return { kind: 'lander', ideal: down + up, losses: loss, spin: 0, total: down + up + loss, burns: [down, up] }
}

export function fetchPreview(level: LevelMeta, spec: FetchSpec, plan: FlightPlanChoice, delivery: string | undefined): FieldPreview {
  const pdi = knobValue(spec.choice, plan.tour)
  const need = fetchNeed(level, spec)
  const { r, b } = orbitSpeed(level)
  const k = 1 / b.radius
  const heron = delivery !== 'tug'
  return {
    title: heron ? 'Heron: down, the sample in, back up' : 'Tug: a sky crane, no way back',
    rows: [
      { label: 'Descent orbit', value: `${spec.descent.periKm} × ${level.start!.altitudeKm} km · ${spec.orbiter.name} at ${level.start!.altitudeKm} km`, ok: null },
      { label: 'PDI range', value: `${pdi} km before the site`, ok: null },
      { label: 'Down · up (impulsive)', value: `${fmtDv(need.burns![0]!)} · ${fmtDv(need.burns![1]!)}`, ok: null },
      { label: 'Rover drive', value: `${fmtTime(spec.surfaceS)} to the cache and back`, ok: null },
      { label: 'Delivery', value: heron ? 'descent stage stays; ascent stage docks' : 'no legs: hovers 20 m up, lowers the rover', ok: heron },
    ],
    ok: heron,
    note: heron
      ? 'Staging on the surface: the ascent stage leaves the descent stage and its empty tanks behind. Liftoff waits for the window when the orbiter is placed for the intercept.'
      : 'A tug has no legs to stand on: it can lower the rover like a sky crane, but it cannot land, so nothing on the surface can fly the sample back.',
    plot: {
      extent: (r / b.radius) * 1.25,
      cx: 0,
      bodies: [{ name: 'Moon', x: 0, y: 0, r: 1, color: '#A1A1AA' }],
      points: [{ name: 'Site', x: 1, y: 0 }],
      path: new Float32Array(0),
      zvc: null,
      rings: [{ r: r * k, color: '#38BDF8', dash: false }],
    },
  }
}

type Phase = 'descent' | 'coast' | 'braking' | 'hover' | 'surface' | 'ascent' | 'dock' | 'docked' | 'over'

export class FetchFlight implements FieldFlight {
  readonly level = 'XIII' as const
  readonly heron: boolean
  phase: Phase
  readonly descent: LanderFlight | null
  ascent: LanderFlight | null = null
  readonly site0: Vec3
  private result: { outcome: 'success' | 'fail'; reason: FieldFail | null } | null = null
  touchdownT: number | null = null
  liftoffT: number | null = null
  dockT: number | null = null
  contactMs: number | null = null
  roverDownT: number | null = null
  missM: number | null = null
  descentKg: number | null = null
  private T = 0
  private burning = false
  private readonly trail = new Trail(10, 1_200)
  private readonly guides: FieldScene['guides']
  private readonly orbitR: number
  private readonly fuel0: { kick: number; sat: number }
  /** The mission clock's zero (the start in orbit); the ascent's liftoff does not restart it. */
  private readonly met0: number | null

  constructor(readonly lvl: LevelMeta, readonly spec: FetchSpec, readonly sim: Simulation, readonly pdiKm: number) {
    this.met0 = sim.state.liftoffT
    this.heron = sim.spec.config.lander?.kind === 'heron'
    this.site0 = siteStart(BODY)
    const { r } = orbitSpeed(lvl)
    this.orbitR = r
    sim.setThrottle(0)
    if (this.heron) {
      this.descent = new LanderFlight(descentSpec(lvl, spec), { type: 'touchdown', body: BODY, siteKm: this.goal.siteKm }, sim, { pdiKm })
      this.phase = 'descent'
    } else {
      this.descent = null
      this.phase = 'coast'
    }
    // The orbiter: circular and equatorial, \`orbiterLeadDeg\` ahead of the craft.
    const s = sim.state
    const a = Math.atan2(s.r[1], s.r[0]) + spec.orbiterLeadDeg * DEG
    const v = Math.sqrt(sim.env.mu / r)
    sim.startTarget([r * Math.cos(a), r * Math.sin(a), 0], [-v * Math.sin(a), v * Math.cos(a), 0])
    this.fuel0 = { kick: s.stages.kick.fuel, sat: s.stages.sat.fuel }
    const p: Vec3 = [1, 0, 0], q: Vec3 = [0, 1, 0]
    this.guides = [{ name: `${spec.orbiter.name}'s orbit`, color: '#38BDF8', points: ringIn(r / UNIT, p, q), closed: true }]
  }

  get goal(): FetchGoal {
    return this.lvl.goal as FetchGoal
  }

  get site(): Vec3 {
    return siteAt(this.site0, this.sim.env.rotationRate, this.sim.state.t)
  }

  /** Orbiter minus craft, m and m/s. */
  relative(): { r: Vec3; v: Vec3 } | null {
    const s = this.sim.state
    const t = s.target
    return t ? { r: sub3(t.r, s.r), v: sub3(t.v, s.v) } : null
  }

  /** The orbiter's lead over the pad (the site) at time t, deg in (−180, 180]. */
  leadAt(t: number): number {
    const s = this.sim.state
    const o = s.target!
    const n = Math.sqrt(this.sim.env.mu / this.orbitR ** 3)
    const th = Math.atan2(o.r[1], o.r[0]) + n * (t - s.t)
    const pad = this.sim.env.rotationRate * t
    let d = (th - pad) / DEG
    d = ((((d + 180) % 360) + 360) % 360) - 180
    return d
  }

  /** The first liftoff after `t0` with the orbiter `liftoffLeadDeg` ahead of the pad. */
  windowAfter(t0: number): number {
    const n = Math.sqrt(this.sim.env.mu / this.orbitR ** 3)
    const rate = (n - this.sim.env.rotationRate) / DEG
    let d = this.spec.liftoffLeadDeg - this.leadAt(t0)
    d = ((d % 360) + 360) % 360
    return t0 + d / rate
  }

  // -- each step -------------------------------------------------------------

  beforeStep(dt: number, _input: PilotInput) {
    const sim = this.sim
    const s = sim.state
    if (this.result || s.crashed) return
    switch (this.phase) {
      case 'descent':
        this.descent!.beforeStep(dt)
        return
      case 'surface':
      case 'ascent':
        this.ascent?.beforeStep(dt)
        if (this.ascent?.phase === 'hold') this.phase = 'dock'
        return
      case 'dock':
        this.flyDock(dt)
        return
      case 'coast':
      case 'braking':
      case 'hover':
        this.flyCrane(dt)
        return
    }
  }

  /** The tug: Act VII's braking law to the low gate, then a hover CRANE_M up over the site. */
  private flyCrane(dt: number) {
    const sim = this.sim
    const s = sim.state
    const up = normalize3(s.r)
    s.guided = true
    if (this.phase === 'coast') {
      const vr = sim.relativeVelocity()
      sim.setTargetDirection(normalize3(scale3(vr, -1)))
      sim.setThrottle(0)
      const range = groundRange(s.r, this.site, sim.radius)
      const closing = dot3(sub3(this.site, s.r), vr) > 0
      if (closing && range <= this.pdiKm * 1000) {
        this.T = brakingTime(range, len3(reject3(vr, up)))
        this.phase = 'braking'
        if (!s.stages.kick.ignited) sim.ignite()
        sim.setThrottle(1)
      }
      return
    }
    if (this.phase === 'braking') {
      const g = lowGate(this.site0, sim.env.rotationRate, s.t + this.T)
      const c = toCommand(explicitAccel(s.r, s.v, g.r, g.v, this.T, sim.env.mu), up, maxAccel(sim))
      if (c.aim) sim.setTargetDirection(c.aim)
      sim.setThrottle(c.throttle)
      this.T -= dt
      if (this.T < BRAKE_HANDOVER_S) this.phase = 'hover'
      return
    }
    // Hover: sink to CRANE_M and hold, the drift over the ground nulled.
    const vr = sim.relativeVelocity()
    const vz = dot3(vr, up)
    const vh = reject3(vr, up)
    const h = sim.altitude
    const r = len3(s.r)
    const vi = reject3(s.v, up)
    const gEff = sim.env.mu / (r * r) - dot3(vi, vi) / r
    const vzDes = -Math.min(3, Math.max(-1, (h - CRANE_M) / 12))
    const az = gEff + 1.5 * (vzDes - vz)
    const off = reject3(sub3(this.site, s.r), up)
    let ah = add3(scale3(vh, -0.25), scale3(off, len3(off) < 300 ? 0.01 : 0))
    // The tug turns on its own reaction wheels, slowly: a tilt of at most 30° from vertical.
    const cap = 0.58 * Math.max(0.5, az)
    if (len3(ah) > cap) ah = scale3(ah, cap / len3(ah))
    const want = add3(scale3(up, Math.max(0, az)), ah)
    const aMax = maxAccel(sim)
    const c = toCommand(want, up, aMax)
    if (c.aim) sim.setTargetDirection(c.aim)
    // Thrust along the axis it has, not the one it is turning to: never push the wrong way.
    sim.setThrottle(aMax > 0 ? Math.min(1, Math.max(0, dot3(want, sim.axis()) / aMax)) : 0)
    if (Math.abs(h - CRANE_M) < 1.5 && Math.abs(vz) < 0.3 && len3(vh) < 0.3) {
      // The rover goes down on its cables; the tug cannot land.
      sim.releasePayloadMass(PAYLOADS.rover.mass)
      this.roverDownT = s.t
      sim.mark('payload-sep', { stage: 'kick' })
      this.phase = 'over'
      this.result = { outcome: 'fail', reason: 'no-ascent' }
    }
  }

  /** Docking: along the line of sight, slowing with the range, on the ascent engine's pulses. */
  private flyDock(dt: number) {
    const sim = this.sim
    const rel = this.relative()!
    const range = len3(rel.r)
    const los = normalize3(rel.r)
    const u = scale3(rel.v, -1)
    if (range < DOCK_CONTACT_M) {
      this.contactMs = Math.max(0, dot3(u, los))
      this.dockT = sim.state.t
      sim.setThrottle(0)
      this.phase = 'docked'
      sim.mark('contact')
      this.result = this.contactMs <= this.goal.dockMs ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: 'collision' }
      return
    }
    const want = scale3(los, Math.min(DOCK_MAX, Math.max(DOCK_MIN, range / DOCK_TAU_S)))
    const err = sub3(want, u)
    const e = len3(err)
    const step = maxAccel(sim) * dt
    if (this.burning ? e < step * 0.5 : e < DOCK_DEADBAND) {
      this.burning = false
      sim.setThrottle(0)
      return
    }
    sim.setLanderAim(err)
    const aligned = dot3(sim.axis(), normalize3(err)) > Math.cos(3 * DEG)
    this.burning = aligned
    sim.setThrottle(aligned ? 1 : 0)
  }

  afterStep() {
    this.watch()
  }

  afterCoast() {
    this.watch()
  }

  private watch() {
    const sim = this.sim
    const s = sim.state
    this.trail.add(s.t, s.r, UNIT)
    if (this.met0 !== null) s.liftoffT = this.met0
    if (this.result) return
    if (s.t > this.goal.withinH * 3_600) {
      this.result = { outcome: 'fail', reason: 'too-late' }
      return
    }
    if (this.phase === 'descent') {
      this.descent!.afterStep()
      if (s.lander?.landed) this.onTouchdown()
      return
    }
    if (this.phase === 'surface' || this.phase === 'ascent') {
      this.ascent?.afterStep()
      if (this.phase === 'surface' && this.liftoffT !== null && s.t >= this.liftoffT && !s.landed) this.phase = 'ascent'
      const a = this.ascent?.verdict()
      if (a?.outcome === 'fail') this.result = { outcome: 'fail', reason: a.reason === 'impact' ? 'collision' : 'fuel' }
    }
  }

  /** Down on the legs: the rover rolls off, the ascent stage waits on the descent stage for the window. */
  private onTouchdown() {
    const sim = this.sim
    const s = sim.state
    this.touchdownT = s.t
    const miss = groundRange(s.r, this.site, sim.radius)
    this.missM = miss
    this.descentKg = this.fuel0.kick - s.stages.kick.fuel
    if (miss > this.goal.siteKm * 1000) {
      this.result = { outcome: 'fail', reason: 'off-site' }
      return
    }
    sim.releasePayloadMass(PAYLOADS.rover.mass)
    this.roverDownT = s.t
    sim.mark('payload-sep', { stage: 'kick' })
    const tL = Math.ceil(this.windowAfter(s.t + this.spec.surfaceS))
    this.liftoffT = tL
    const o = s.target!
    const spec: LanderSpecData = {
      kind: 'heron',
      body: BODY,
      descentFill: 0,
      ascentFill: 1,
      start: { type: 'surface' },
      choice: { key: 'liftoffS', min: 0, max: 1e9, step: 1, default: tL },
      target: { name: this.spec.orbiter.name, altitudeKm: this.lvl.start!.altitudeKm, leadDeg: Math.atan2(o.r[1], o.r[0]) / DEG },
    }
    // The ascent stage on the descent stage at the site (startLanderOnSurface), the orbiter as it is now.
    this.ascent = new LanderFlight(spec, { type: 'ascent', body: BODY, rangeM: 200, speedMs: 0.5, withinMin: 1e9 }, sim, { liftoffS: tL })
    // Standing on the descent stage (as a pad start does) until the ascent engine lifts it.
    s.landed = true
    this.phase = 'surface'
  }

  nextEvent(): number {
    const s = this.sim.state
    if (this.result) return Infinity
    if (this.phase === 'descent') return this.descent!.nextEvent()
    if (this.phase === 'surface' || this.phase === 'ascent') return this.ascent?.nextEvent() ?? Infinity
    if (this.phase === 'coast') {
      const vr = this.sim.relativeVelocity()
      const vh = len3(reject3(vr, normalize3(s.r)))
      const left = groundRange(s.r, this.site, this.sim.radius) - this.pdiKm * 1000
      return s.t + Math.max(0, left) / Math.max(1, (vh * this.sim.radius) / len3(s.r))
    }
    return s.t
  }

  maxWarp(w: number): number {
    if (this.phase === 'descent') return this.descent!.maxWarp(w)
    if (this.phase === 'surface' || this.phase === 'ascent') return this.ascent ? this.ascent.maxWarp(w) : w
    if (this.phase === 'dock' || this.phase === 'braking' || this.phase === 'hover') return Math.min(w, 10)
    return w
  }

  checkGoal(): GoalCheck {
    return { met: this.result?.outcome === 'success' }
  }

  verdict() {
    return this.result
  }

  dvToGoal(): number {
    if (this.result) return 0
    const n = fetchNeed(this.lvl, this.spec)
    if (this.phase === 'descent' || this.phase === 'coast' || this.phase === 'braking' || this.phase === 'hover') return n.ideal
    if (this.phase === 'surface') return n.burns![1]!
    return 0
  }

  precision(): Partial<Record<FieldMetric, number>> {
    return this.contactMs !== null ? { dockMs: this.contactMs } : {}
  }

  flown(): FieldFlown {
    const sim = this.sim
    const s = sim.state
    const rows: FieldRow[] = []
    rows.push({ label: 'Delivery', value: this.heron ? 'Heron · descent and ascent stages' : 'Tug · sky crane', ok: this.heron })
    const used = this.descentKg ?? this.fuel0.kick - s.stages.kick.fuel
    rows.push({ label: this.heron ? 'Descent propellant' : 'Tug propellant', value: `${Math.round(used).toLocaleString('en-US')} kg burned`, ok: null })
    if (this.touchdownT !== null) rows.push({ label: 'Touchdown', value: `${fmtTime(this.touchdownT)} · ${Math.round(this.missM ?? 0)} m from the site`, ok: true })
    if (this.roverDownT !== null) rows.push({ label: 'Rover down', value: fmtTime(this.roverDownT), ok: true })
    if (this.liftoffT !== null) rows.push({ label: 'Liftoff', value: fmtTime(this.liftoffT), ok: null })
    if (this.heron) rows.push({ label: 'Ascent propellant', value: `${Math.round(this.fuel0.sat - s.stages.sat.fuel).toLocaleString('en-US')} kg`, ok: null })
    if (this.contactMs !== null) rows.push({ label: 'Docked', value: `${this.contactMs.toFixed(2)} m/s at contact`, ok: this.contactMs <= this.goal.dockMs })
    rows.push({ label: 'Mission time', value: fmtTime(s.t), ok: null })
    return { rows, dvSpent: s.dvSpent }
  }

  hud(): FieldHud {
    const sim = this.sim
    const s = sim.state
    const rows: FieldRow[] = []
    const rel = this.relative()
    rows.push({ label: 'Delivery', value: this.heron ? 'Heron · two stages' : 'Tug · no legs', ok: null })
    rows.push({ label: 'To the site', value: fmtKm(groundRange(s.r, this.site, sim.radius), 1), ok: null })
    if (s.stages.kick.attached) rows.push({ label: this.heron ? 'Descent propellant' : 'Tug propellant', value: `${Math.round(s.stages.kick.fuel).toLocaleString('en-US')} kg`, ok: s.stages.kick.fuel > 0 })
    if (this.heron) rows.push({ label: 'Ascent propellant', value: `${Math.round(s.stages.sat.fuel).toLocaleString('en-US')} kg`, ok: s.stages.sat.fuel > 0 })
    if (rel) rows.push({ label: `${this.spec.orbiter.name}`, value: `${fmtKm(len3(rel.r), len3(rel.r) < 10_000 ? 2 : 0)} · ${len3(rel.v).toFixed(len3(rel.v) < 10 ? 2 : 0)} m/s`, ok: this.phase === 'docked' ? true : null })
    if (this.liftoffT !== null && s.t < this.liftoffT) rows.push({ label: 'Launch window', value: `in ${fmtTime(this.liftoffT - s.t)} (${this.spec.orbiter.name} ${this.spec.liftoffLeadDeg}° from overhead)`, ok: null })
    const status = this.result
      ? this.result.outcome === 'success' ? `Docked with ${this.spec.orbiter.name}` : 'Goal lost'
      : this.phase === 'descent' ? `Descent: ${this.descent!.phase}`
      : this.phase === 'coast' ? 'Coasting to PDI'
      : this.phase === 'braking' ? 'Braking burn'
      : this.phase === 'hover' ? 'Sky crane: hovering down'
      : this.phase === 'surface' ? `Rover out for the sample · liftoff in ${fmtTime((this.liftoffT ?? s.t) - s.t)}`
      : this.phase === 'ascent' ? `Ascent: ${this.ascent?.phase ?? ''}`
      : this.phase === 'dock' ? 'Closing in to dock' : 'Docked'
    return { level: 'XIII', kind: 'fetch', status, rows, progress: null, distance: { label: 'Altitude', m: sim.altitude }, fiction: false }
  }

  scene(): FieldScene {
    const s = this.sim.state
    const k = 1 / UNIT
    const b = BODIES[BODY]
    const points: { name: string; p: Vec3 }[] = []
    if (s.target) points.push({ name: this.spec.orbiter.name, p: scale3(s.target.r, k) })
    const site = this.site
    points.push({ name: this.roverDownT !== null ? 'Rover' : 'Site', p: scale3(site, k * (1 + 300 / b.radius)) })
    return {
      unitM: UNIT,
      frame: 'inertial',
      bodies: [{ name: 'Moon', p: vec3(), radius: b.radius * k, color: '#A1A1AA', look: 'body' }],
      points,
      craft: scale3(s.r, k),
      trail: this.trail.array(),
      zvc: null,
      guides: this.guides,
      arrow: null,
      version: 0,
      // Orbit holds the whole orbit clear of the HUD cards (the craft stays in view all the way round).
      stops: [2000 * k, 0.6, 2.3 * this.orbitR * k, 3 * this.orbitR * k, 10 * this.orbitR * k],
      startStop: 2,
    }
  }

  card(type: SimEventType, _ev: SimEvent, _n: number): KeplerCard | null {
    const s = this.sim.state
    if (type === 'touchdown') {
      const m = this.sim.mass()
      return {
        type,
        title: 'Down at the site',
        text: `The rover rolls off and drives to the sample cache. The ascent stage will leave the descent stage — its engine, legs and empty tanks — on the surface, so it lifts only ${Math.round(m - (this.sim.spec.kick?.dryMass ?? 0) - s.stages.kick.fuel).toLocaleString('en-US')} kg.`,
        equation: `Δv = Isp g₀ ln(m₀/m_f) · descent stage left: ${Math.round(this.sim.spec.kick?.dryMass ?? 0).toLocaleString('en-US')} kg dry`,
        more: 'Staging on the surface is why the lunar module had two stages: carrying the descent tanks back up would cost the ascent most of its Δv.',
      }
    }
    if (type === 'payload-sep' && !this.heron) {
      return {
        type,
        title: 'Rover down on its cables',
        text: 'The tug hovered 20 m up and lowered the rover, as a sky crane does. It has no legs: it can fly away, but it cannot land, so the sample stays on the surface.',
        equation: 'hover: T = m g_moon · throttle = m g / T_max',
        more: 'Curiosity and Perseverance landed this way on Mars. A sample return needs something that stands on the ground and can lift off again.',
      }
    }
    if (type === 'contact') {
      return {
        type,
        title: `Docked with ${this.spec.orbiter.name}`,
        text: `In along the line of sight, slowing with the range: contact at ${(this.contactMs ?? 0).toFixed(2)} m/s.`,
        equation: `v_close = clamp(range / ${DOCK_TAU_S} s, ${DOCK_MIN}, ${DOCK_MAX}) m/s`,
        more: 'Act V: the closing speed falls with the range, so the last metres take the longest.',
      }
    }
    if (type === 'insertion') {
      const rel = this.relative()
      const d = rel ? len3(rel.r) : 0
      return {
        type,
        title: 'Ascent stage in orbit',
        text: `The ascent stage is in orbit, ${fmtKm(d, d < 10_000 ? 2 : 0)} from ${this.spec.orbiter.name}, with ${Math.round(s.stages.sat.fuel).toLocaleString('en-US')} kg of propellant left. It lifted off with ${this.spec.orbiter.name} ${this.spec.liftoffLeadDeg}° from overhead, so the two orbits meet in phase: a short transfer closes the rest.`,
        equation: 'liftoff when θ_orbiter − θ_pad = lead · window every 2π / (n − ω) s',
        more: 'Apollo ascent stages lifted off when the command module was in the right place overhead, for the same reason.',
      }
    }
    return null
  }
}
