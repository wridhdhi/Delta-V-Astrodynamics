/**
 * Act VII: the Launch HUD's lander rows. Every number is read from the sim
 * state (radar altitude over the smooth surface, velocity over the turning
 * ground, the engine and tanks, the shell and canopies) or from the flight
 * computer's own record; SI units (the cards format them).
 */
import { BODIES } from '@/sim/bodies'
import { DEG } from '@/sim/constants'
import { LANDERS, type LanderKind } from '@/sim/lander'
import { angle3, normalize3 } from '@/sim/vec3'
import { PHASE_LABEL, type LanderChoiceKey, type LanderFlight, type LanderGoal } from './lander'

export interface LanderHud {
  kind: LanderKind
  craftName: string
  bodyName: string
  goal: LanderGoal
  /** What the computer is flying now. */
  phase: string
  choiceKey: LanderChoiceKey
  choice: number
  /** Radar altitude over the surface, m; vertical (up +) and horizontal speed over the ground, m/s. */
  radarAlt: number
  vz: number
  vh: number
  /** Axis tilt from the local vertical, deg. */
  tiltDeg: number
  /** Throttle now and the hover throttle m·g/T (null: no engine on the stack), 0..1. */
  throttle: number
  hover: number | null
  /** Thrust over local weight, T / (m g) (null: no engine). */
  twrLocal: number | null
  /** Propellant in the active stage and what it loaded, kg. */
  fuelKg: number
  fuelLoadedKg: number
  /** 7.1: ground range to the site, m. */
  rangeToSite: number | null
  /** In the air: Mach, dynamic pressure (Pa), sensed load (g), heat flux (W/m²), peak load (g). */
  mach: number
  q: number
  g: number
  peakG: number
  heatFlux: number
  /** The shell and canopies now. */
  shield: boolean | null
  backshell: boolean | null
  canopies: { name: string; phase: string; diameter: number }[]
  legs: boolean
  /** 7.3: battery used, % (null: none). */
  batteryPct: number | null
  /** 7.4: the orbiter relative to the craft. */
  target: { name: string; altitudeKm: number; range: number; speed: number; closing: number } | null
  limits: { vertical: number; horizontal: number; tiltDeg: number }
  landed: boolean
}

export function landerHud(f: LanderFlight): LanderHud {
  const sim = f.sim
  const s = sim.state
  const l = s.lander!
  const spec = LANDERS[l.kind]
  const { vz, vh } = f.groundSpeeds()
  const hover = f.hoverThrottle()
  const hasEngine = Number.isFinite(hover)
  const rel = f.relativeNumbers()
  return {
    kind: l.kind,
    craftName: spec.name,
    bodyName: BODIES[f.spec.body].name,
    goal: f.goal,
    phase: PHASE_LABEL[f.phase],
    choiceKey: f.spec.choice.key,
    choice: f.choice,
    radarAlt: Math.max(0, sim.altitude),
    vz,
    vh,
    tiltDeg: angle3(sim.axis(), normalize3(s.r)) / DEG,
    throttle: s.throttle,
    hover: hasEngine ? hover : null,
    twrLocal: hasEngine && hover > 0 ? 1 / hover : null,
    fuelKg: f.spec.start.type === 'surface' ? s.stages.sat.fuel : s.stages.kick.fuel,
    fuelLoadedKg: f.fuelLoaded,
    rangeToSite: f.spec.start.type === 'orbit' ? f.rangeToSite() : null,
    mach: l.mach,
    q: l.q,
    g: l.g,
    peakG: l.peakG,
    heatFlux: l.heatFlux,
    shield: spec.aeroshell ? l.shield : null,
    backshell: spec.aeroshell ? l.backshell : null,
    canopies: spec.canopies.map((c, i) => ({ name: c.name, phase: l.canopies[i]!.phase, diameter: l.canopyD[i] ?? c.diameter })),
    legs: l.legs,
    batteryPct: f.batteryPct(),
    target: rel && f.spec.target ? { name: f.spec.target.name, altitudeKm: f.spec.target.altitudeKm, range: rel.range, speed: rel.speed, closing: rel.closing } : null,
    limits: { vertical: spec.touchdown.vertical, horizontal: spec.touchdown.horizontal, tiltDeg: spec.touchdown.tilt / DEG },
    landed: l.landed,
  }
}
