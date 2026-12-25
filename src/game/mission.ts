/**
 * Goal check, win / fail rules and stars. Pure functions of sim numbers.
 *
 * Win:  every goal tolerance holds with the engines shut down.
 * Fail: the vehicle is lost (impact, breakup), the flight is aborted, Δv runs
 *       out short of the goal, the ascent losses pass the level's limit, or
 *       the payload is released on a wrong orbit (periapsis under 120 km is
 *       always wrong for an orbit goal).
 * Stars (each needs the one before):
 *   ★    goal met.
 *   ★★   Δv margin at the end ≥ 10% of the level's Need.
 *   ★★★  no breakpoint skipped and the level's precision bonus (1.4: e < 0.002).
 */
import { DEG, R_EARTH } from '@/sim/constants'
import type { OrbitElements } from '@/sim/orbit'
import type { LevelGoal, Precision, PrecisionMetric } from './levels'
import { LANDER_FAIL_TEXT, type LanderFailReason } from './landerText'
import { isVoyageGoal } from './voyage'
import { isRealOrbitGoal } from './realOrbits'
import { isHeavyGoal } from './heavy'
import { isStrangeGoal } from './strange'
import { isLanderGoal } from './lander'
import { isFieldGoal, type FieldFail, type FieldMetric } from './fieldFlight'

/** Periapsis below this after the final burn fails an orbit flight (spec). */
export const ORBIT_MIN_PE = 120_000
/** ★★ margin. */
export const STAR2_MARGIN = 0.1
/** Inclination tolerance when the level does not give one, deg. */
export const DEFAULT_INCLINATION_TOLERANCE = 0.5

/**
 * Each goal criterion on its own (undefined: not part of this goal).
 * Orbit: ap, pe, e, inc (only with a required inclination), losses (only with a limit).
 * Altitude: alt (above the line now), ap (the coast will get there).
 */
export interface GoalCheck {
  ap?: boolean
  pe?: boolean
  e?: boolean
  inc?: boolean
  losses?: boolean
  /** Engine burns within the level's limit. */
  burns?: boolean
  alt?: boolean
  /** Argument of periapsis and node within tolerance (orbit goals that set them). */
  argp?: boolean
  raan?: boolean
  /** Ground track: the closest pass in the window is within the miss distance. */
  pass?: boolean
  /** Prediction: the crossing came within the tolerance of the locked time. */
  predict?: boolean
  /** Slot: over the slot's longitude, and holding still there (drift within the limit). */
  lon?: boolean
  drift?: boolean
  /** Entry: peak g and heat load inside their limits, splashed down soft enough, inside the target circle. */
  g?: boolean
  heat?: boolean
  splash?: boolean
  target?: boolean
  /** Landing: standing on its legs (they took the touchdown), and on the pad. */
  landed?: boolean
  pad?: boolean
  /** Rendezvous: inside the range of the aim point, slow enough relative to it; docking: latched. */
  range?: boolean
  relSpeed?: boolean
  docked?: boolean
  /** Voyage (Act VI): into the target's SOI; periapsis in its band; on a closed orbit about it; apoapsis under the limit; perihelion after a flyby under the limit. */
  soi?: boolean
  periapsis?: boolean
  captured?: boolean
  apoapsis?: boolean
  perihelion?: boolean
  met: boolean
}

export interface GoalContext {
  /** Altitude now, m. */
  altitude: number
  /** Ascent losses so far (gravity + drag + steering), m/s. */
  losses: number
  /** Engine burns started so far. */
  burns: number
  /** Ground track: closest pass so far in the window, m (null before the window), and whether that pass is over. */
  passMiss?: number | null
  passDone?: boolean
  /** Prediction: crossing time minus the locked prediction, s (null until the crossing). */
  predictError?: number | null
  /** Slot: |longitude − slot|, deg, and the ground drift, deg/day. */
  lonErrorDeg?: number
  driftDegPerDay?: number
  /** Entry: peak g (before the canopies), heat load (J/m²), splash speed (m/s, null until down), splash point to target (m, null until down). */
  entry?: { peakG: number; heatLoad: number; splashSpeed: number | null; miss: number | null }
  /** Landing: standing on its legs, and the touchdown point to the pad's centre, m (null until down). */
  landing?: { landed: boolean; miss: number | null }
  /** Rendezvous: distance and relative speed to the aim point, m and m/s; docking: latched (null: not a docking level). */
  rendezvous?: { range: number; speed: number; docked: boolean | null }
}

/** |a − b| for angles, deg, in [0, 180]. */
export function angleDiffDeg(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360)
  return d > 180 ? 360 - d : d
}

export function checkGoal(el: OrbitElements, goal: LevelGoal, ctx: GoalContext): GoalCheck {
  // A voyage is checked on its watch of the flight (voyage.ts, through the session).
  if (isVoyageGoal(goal)) return { met: false }
  // Act VIII and 10.1 are checked by their own flights (realOrbits.ts, heavy.ts, through the session).
  if (isRealOrbitGoal(goal) || isHeavyGoal(goal)) return { met: false }
  // Act XI: its flights check their own goals (strange.ts, through the session).
  if (isStrangeGoal(goal)) return { met: false }
  // A lander is checked by its flight computer (lander.ts, through the session).
  if (isLanderGoal(goal)) return { met: false }
  // Acts IX–X: the field flight checks its own goal (fieldFlight.ts, through the session).
  if (isFieldGoal(goal)) return { met: false }
  if (goal.type === 'groundtrack') {
    const pass = ctx.passMiss !== undefined && ctx.passMiss !== null && ctx.passMiss <= goal.missKm * 1000
    return { pass, met: pass && ctx.passDone === true }
  }
  if (goal.type === 'predict') {
    const predict = ctx.predictError !== undefined && ctx.predictError !== null && Math.abs(ctx.predictError) <= goal.toleranceS
    return { predict, met: predict }
  }
  if (goal.type === 'slot') {
    const lon = ctx.lonErrorDeg !== undefined && ctx.lonErrorDeg <= goal.lonTolDeg
    const drift = ctx.driftDegPerDay !== undefined && Math.abs(ctx.driftDegPerDay) <= goal.driftMaxDegDay
    const e = el.e < goal.eMax
    const inc = el.inc / DEG <= goal.incMaxDeg
    const out: GoalCheck = { lon, drift, e, inc, met: false }
    if (goal.maxBurns !== undefined) out.burns = ctx.burns <= goal.maxBurns
    out.met = lon && drift && e && inc && out.burns !== false
    return out
  }
  if (goal.type === 'entry') {
    const x = ctx.entry
    const g = x !== undefined && x.peakG <= goal.gMax
    const heat = x !== undefined && x.heatLoad <= goal.heatLoadMaxMJ * 1e6
    const splash = x !== undefined && x.splashSpeed !== null && x.splashSpeed <= goal.splashMaxMs
    const out: GoalCheck = { g, heat, splash, met: false }
    if (goal.target) out.target = x !== undefined && x.miss !== null && x.miss <= goal.target.radiusKm * 1000
    out.met = g && heat && splash && out.target !== false
    return out
  }
  if (goal.type === 'landing') {
    const x = ctx.landing
    const landed = x !== undefined && x.landed
    const pad = landed && x.miss !== null && x.miss <= goal.padRadiusM
    return { landed, pad, met: pad }
  }
  if (goal.type === 'rendezvous') {
    const x = ctx.rendezvous
    if (x && x.docked !== null) return { docked: x.docked, met: x.docked }
    const range = x !== undefined && x.range <= goal.rangeMaxM
    const relSpeed = x !== undefined && x.speed <= goal.speedMaxMs
    return { range, relSpeed, met: range && relSpeed }
  }
  if (goal.type === 'altitude') {
    const target = goal.altitudeKm * 1000
    const alt = ctx.altitude >= target
    const ap = el.apAlt >= target
    return { alt, ap, met: alt }
  }
  const tol = goal.altitudeToleranceKm * 1000
  const apT = (goal.apoapsisKm ?? goal.altitudeKm) * 1000
  const peT = (goal.periapsisKm ?? goal.altitudeKm) * 1000
  const elliptic = el.e < 1 && Number.isFinite(el.ra)
  const ap = elliptic && Math.abs(el.apAlt - apT) <= tol
  const pe = elliptic && el.rp > R_EARTH && Math.abs(el.peAlt - peT) <= tol
  const out: GoalCheck = { ap, pe, met: false }
  if (goal.eccentricityMax !== undefined) out.e = el.e < goal.eccentricityMax
  if (goal.maxBurns !== undefined) out.burns = ctx.burns <= goal.maxBurns
  if (goal.inclinationDeg !== undefined) {
    const incTol = goal.inclinationToleranceDeg ?? DEFAULT_INCLINATION_TOLERANCE
    out.inc = Math.abs(el.inc / DEG - goal.inclinationDeg) <= incTol
  }
  if (goal.lossMaxKmS !== undefined) out.losses = ctx.losses <= goal.lossMaxKmS * 1000
  // ω and Ω only mean something on an orbit with a shape and a tilt.
  if (goal.argPeriapsisDeg !== undefined) out.argp = elliptic && el.e > 0.005 && angleDiffDeg(el.argp / DEG, goal.argPeriapsisDeg) <= (goal.argPeriapsisToleranceDeg ?? 5)
  if (goal.raanDeg !== undefined) out.raan = angleDiffDeg(el.raan / DEG, goal.raanDeg) <= (goal.raanToleranceDeg ?? 1)
  out.met = ap && pe && out.e !== false && out.inc !== false && out.losses !== false && out.burns !== false && out.argp !== false && out.raan !== false
  return out
}

/**
 * Cheapest plane change (at apoapsis, where the orbit is slowest) that brings
 * the inclination inside the tolerance: 2·v·sin(Δi/2), m/s. 0 when already inside.
 */
export function planeChangeDv(el: OrbitElements, goalInclinationDeg: number, toleranceDeg: number): number {
  const di = Math.max(0, Math.abs(el.inc / DEG - goalInclinationDeg) - toleranceDeg) * DEG
  if (di === 0) return 0
  const vAp = Number.isFinite(el.ra) && el.ra > 0 ? Math.abs(el.h) / el.ra : Infinity
  return 2 * vAp * Math.sin(di / 2)
}

export type FailReason =
  | 'impact'
  | 'breakup'
  | 'abort'
  | 'fuel'
  | 'low-pe'
  | 'wrong-orbit'
  | 'losses'
  | 'inclination'
  | 'burns'
  | 'kick-dv'
  | 'missed-pass'
  | 'prediction'
  | 'slot-time'
  | 'g-load'
  | 'burn-through'
  | 'skip-out'
  | 'no-entry'
  | 'hard-landing'
  | 'missed-target'
  | 'crash-landing'
  | 'stopped-high'
  | 'off-pad'
  | 'rv-miss'
  | 'rv-time'
  | 'collision'
  | 'hard-dock'
  | 'soft-dock'
  | 'misaligned'
  | 'missed-soi'
  | 'no-capture'
  | 'too-low'
  | 'wide-pass'
  | 'weak-flyby'
  | 'node-drift'
  | 'perigee-drift'
  | 'lifetime'
  | 'no-liftoff'
  | 'fell-back'
  | 'against-spin'
  | 'escaped'
  | LanderFailReason
  | FieldFail

export const FAIL_TEXT: Record<FailReason, { title: string; text: string }> = {
  impact: { title: 'Vehicle lost on impact', text: 'The vehicle hit the ground.' },
  breakup: {
    title: 'Structural breakup',
    text: 'The angle of attack grew while dynamic pressure was high. The bending load q·α passed the structural limit.',
  },
  abort: { title: 'Flight aborted', text: 'The engines were shut down and guidance released.' },
  fuel: { title: 'Out of Δv', text: 'All propellant is spent and the goal was not reached.' },
  'low-pe': { title: 'Periapsis too low', text: 'After the final burn the periapsis is below 120 km. The orbit decays in the air.' },
  'wrong-orbit': { title: 'Wrong orbit', text: 'The payload was released outside the goal tolerances. It cannot change its orbit.' },
  inclination: {
    title: 'Inclination out of reach',
    text: 'The orbit plane is too far from the goal: a plane change costs 2·v·sin(Δi/2), more Δv than is left. A direct ascent from latitude φ reaches only i ≥ φ.',
  },
  burns: {
    title: 'No burns left',
    text: 'Every burn this level allows is spent and the orbit is off the goal. Speed at one point fixes the whole orbit (vis-viva): cut off the moment the far side reaches its target.',
  },
  'kick-dv': {
    title: 'Kick motor mis-sized',
    text: 'The kick motor burned all its propellant and the orbit missed the goal. A solid cannot throttle or shut down, so its load is its Δv: m₀/m_f = e^(Δv/vₑ). Load only what the burn needs.',
  },
  'missed-pass': {
    title: 'Missed the pass',
    text: 'The window closed with the ground track too far from the site. Each orbit the track moves west by the Earth’s turn in one period; a longer period arrives later and lands further west.',
  },
  prediction: {
    title: 'Prediction off',
    text: 'The debris crossed the altitude outside the tolerance of your time. Find ν at that radius, then E and M; the time is the change in M divided by n.',
  },
  'slot-time': {
    title: 'Not on station in time',
    text: 'The time limit ran out before the satellite stood still over its slot. Drift rate = 360° · (T₀ − T) / T₀ per revolution: a shorter period drifts east, a longer one west. Burn into the drift orbit, wait whole revolutions, then burn the same amount back.',
  },
  'g-load': {
    title: 'Entry too steep',
    text: 'The deceleration passed the crew limit. A steep entry dives into thick air at full speed and sheds it in seconds. A smaller retro burn gives a shallower flight-path angle at 120 km; lift held up stretches the entry out.',
  },
  'burn-through': {
    title: 'Heat shield burned through',
    text: 'The heat load passed the shield’s budget. A shallow entry heats more gently (q̇ = k√(ρ/rₙ)v³) but for much longer, and the total is what chars through the ablator. Burn a little more to steepen the entry.',
  },
  'skip-out': {
    title: 'Skipped out',
    text: 'The capsule dipped into the air and climbed back out of it. Too shallow, with too much lift up: it bounces off the top of the atmosphere like a stone on water.',
  },
  'no-entry': {
    title: 'Never came down',
    text: 'The retro burn left perigee above 100 km. The orbit only grazes the thin upper air. Lower perigee into the atmosphere: more Δv against the velocity.',
  },
  'hard-landing': {
    title: 'Hit the water too fast',
    text: 'The capsule came down faster than the splashdown limit. Each canopy must open inside its window: the drogues below Mach 1.5 and 8 kPa, the mains below Mach 0.5 and 1.8 kPa, early enough to fill. Terminal speed is √(2mg / ρC_dA).',
  },
  'missed-target': {
    title: 'Outside the recovery zone',
    text: 'The splash point fell outside the target circle. The retro burn time sets the downrange point; lift steers the rest. Lift up flies further, lift down shorter, and banking to one side moves the splash across the track.',
  },
  'crash-landing': {
    title: 'Came down too hard',
    text: 'The booster reached the ground faster than its legs can take (6 m/s down, 2 m/s across, 10° of tilt). Lit too low, even full thrust cannot stop it in the height left: stopping from speed v at a net deceleration a − g takes a height of v² / 2(a − g).',
  },
  'stopped-high': {
    title: 'Stopped in mid-air',
    text: 'The landing burn brought the booster to a stop above the ground and it fell the rest of the way. Three engines at their 40% floor still push the near-empty booster harder than gravity pulls: it cannot hover. Light later, so the burn ends at the ground.',
  },
  'off-pad': {
    title: 'Down off the pad',
    text: 'The booster stood up on its legs, but outside the pad. The boostback aims where it will come down, the grid fins walk that point onto the pad on the way down, and the landing burn tilts to take out the last of the miss: lit too low, it has no time to.',
  },
  'rv-miss': {
    title: 'Missed the target',
    text: 'The plan is flown and the chaser is not at the aim point. Its distance or its speed relative to the target is over the limit. A small error in the first burn grows along the transfer.',
  },
  'rv-time': {
    title: 'Not there in time',
    text: 'The time limit ran out before the chaser reached the aim point.',
  },
  collision: {
    title: 'Collision',
    text: 'The chaser passed within 5 m of the target faster than 1 m/s.',
  },
  'hard-dock': {
    title: 'Docked too hard',
    text: 'The ports met faster than 0.15 m/s. The latches cannot take the shock and the craft bounce apart. Slow down over the last metres.',
  },
  'soft-dock': {
    title: 'Too soft to latch',
    text: 'The ports met slower than 0.03 m/s. The capture latches need a small push to close.',
  },
  misaligned: {
    title: 'Ports misaligned',
    text: 'The ports met off the centre line (more than 0.1 m) or tilted (more than 2°). Null the sideways drift before the last metres.',
  },
  'missed-soi': {
    title: 'Missed the sphere of influence',
    text: 'The probe never came within the target’s sphere of influence. The burn sets where the far side of the orbit goes and when it gets there; the target has to be at that point at that time.',
  },
  'no-capture': {
    title: 'Not captured',
    text: 'The probe passed periapsis still faster than escape speed and left. A capture burn has to take the hyperbola’s excess away at periapsis: Δv = √(v∞² + 2μ/rₚ) − √(μ(2/rₚ − 2/(rₚ + rₐ))). Deeper periapsis, less Δv.',
  },
  'too-low': {
    title: 'Too low past the planet',
    text: 'The pass went below the floor and into the air. The turn grows as rₚ shrinks, δ = 2 asin(1 / (1 + rₚv∞²/μ)), but only down to the top of the atmosphere.',
  },
  'wide-pass': {
    title: 'Pass too wide',
    text: 'The probe went past the planet outside the periapsis band. The miss distance b of the approach sets it: rₚ = (μ/v∞²)(√(1 + (b v∞²/μ)²) − 1). A correction across the velocity moves b.',
  },
  'weak-flyby': {
    title: 'Flyby too weak',
    text: 'The probe left the planet with its perihelion above the goal. A wider pass turns v∞ less. Fly closer: smaller rₚ, bigger δ, a bigger change of the orbit around the Sun.',
  },
  'node-drift': {
    title: 'The node drifted off the Sun',
    text: 'J₂ turns the node at Ω̇ = −(3/2) n J₂ (R/p)² cos i. Over the watch it did not keep up with the Sun’s 0.9856°/day, so the local time of the node drifted. Retrograde orbits turn east: pick the inclination that makes Ω̇ = 0.9856°/day at this altitude.',
  },
  'perigee-drift': {
    title: 'The perigee drifted',
    text: 'J₂ turns the perigee at ω̇ = (3/4) n J₂ (R/p)² (5 cos² i − 1). Only at 63.4° (cos² i = 1/5) does it stand still; off it the apogee slides away from the northern latitudes it was meant to hang over.',
  },
  lifetime: {
    title: 'Still up after 25 years',
    text: 'Drag up here is weak: ȧ ≈ −√(μa) ρ B with B = C_d A / m. Twenty-five years did not bring the perigee down to the top of the air. A bigger area for the same mass (a drag sail) raises B and shortens the decay roughly in proportion.',
  },
  'no-liftoff': {
    title: 'No liftoff',
    text: 'Thrust at the pad was below the weight at this planet’s gravity: thrust-to-weight under 1. On a 1.4 g world the same stack weighs 1.4 times as much, and nothing leaves the ground until T / (m g) > 1.',
  },
  escaped: {
    title: 'Escaped',
    text: 'The vehicle left for good: faster than escape speed v_esc = √(2μ/r), or out past the sphere where this body’s pull wins over its neighbour’s. Nothing brings it back.',
  },
  'fell-back': {
    title: 'Fell back',
    text: 'Every stage burned out short of orbital speed. Orbit here needs √(μ/r) and the gravity loss grows with g: more thrust early (heavy boosters) and more Δv, or it falls back.',
  },
  'against-spin': {
    title: 'Launched against the spin',
    text: 'Every stage burned out short of orbital speed. The pad moves with the ground at ωR: a launch with the turn starts with that much of orbital speed, a launch against it has to cancel it first, 2ωR more Δv in all. A world that spins backwards turns west: launch west.',
  },
  'gate-shut': {
    title: 'The gate stayed shut',
    text: 'After the TLI the Jacobi constant was still above C(L1). The zero-velocity curves closed the Earth off from L1: no coasting arc can cross a curve where 2U = C. Burn more: C = 2U − v² falls as the speed grows.',
  },
  'short-of-l1': {
    title: 'Fell short of L1',
    text: 'The gate was open (C below C(L1)) but the arc never got there. C says where the craft may go, not that it goes: a tangential burn keeps the angular momentum it gives, and the apogee stayed short of L1. A little more TLI lifts it.',
  },
  'missed-l1': {
    title: 'Not at L1',
    text: 'The arrival burn ended too far from L1 or too fast in the rotating frame. The craft has to be there, and moving with the Moon: v = ω × r.',
  },
  'left-halo': {
    title: 'Left the halo',
    text: 'The craft drifted more than the limit from the reference halo. The orbit is unstable: an error grows by λ ≈ 1,163 each revolution (e-folding in about 2 days). Trim the unstable mode every few days.',
  },
  'missed-moon': {
    title: 'Missed the Moon',
    text: 'The arc did not bring the probe to the planned lunar periapsis. A low-energy arc is sensitive: the Sun has to be where the plan put it, on the launch day of the arc.',
  },
  'moon-impact': {
    title: 'Hit the Moon',
    text: 'The probe came down on the Moon. The periapsis of the arrival was below the surface.',
  },
  'no-lunar-orbit': {
    title: 'Wrong lunar orbit',
    text: 'After the LOI the orbit about the Moon was outside the goal: not circular at 100 km.',
  },
  'too-late': {
    title: 'Out of time',
    text: 'The time limit ran out before the goal was met.',
  },
  slot: {
    title: 'Smallsat out of its slot',
    text: 'A smallsat was released off its slot: its phase along the orbit (or its height) is outside the tolerance, and it has no engine to move.',
  },
  'no-ascent': {
    title: 'No way back up',
    text: 'The rover is down, but nothing that landed can fly the sample back to the orbiter.',
  },
  'burn-up': {
    title: 'Burned up in the air',
    text: 'The pass went too deep: the heat load passed what the heat shield can take.',
  },
  'missed-flyby': {
    title: 'Missed the flyby',
    text: 'A planned flyby did not happen: the craft crossed the moon’s orbit outside its sphere of influence.',
  },
  unstable: {
    title: 'Unstable orbit',
    text: 'The orbit did not hold: each swing of the two stars kicked it, the kicks added up, and its eccentricity passed the limit. Around a binary only orbits beyond the critical radius (about the Holman–Wiegert radius) keep their shape.',
  },
  'stype-unstable': {
    title: 'No orbit holds here',
    text: 'The orbit about the star did not hold: each pass of the companion star kicked it, the kicks added up, and its eccentricity passed the limit (or it came loose). About one star of a binary only orbits inside the critical radius keep their shape: about a quarter of the stars’ separation for this pair (Holman and Wiegert). A planet listed out there cannot last either.',
  },
  'star-impact': {
    title: 'Into a star',
    text: 'The probe passed inside a star.',
  },
  ejected: {
    title: 'Ejected',
    text: 'The binary’s pull threw the probe out of the system. Inside the critical radius each close pass of a star changes the orbit a little more, until it escapes.',
  },
  'off-orbit': {
    title: 'Off the chosen orbit',
    text: 'The probe ended away from the circular orbit picked in the Design view: radius or eccentricity outside the goal.',
  },
  losses: {
    title: 'Losses over the limit',
    text: 'Gravity, drag and steering losses passed the level limit. Climb out of the thick air sooner, and turn with the velocity, not across it.',
  },
  ...LANDER_FAIL_TEXT,
}

/** The final numbers a precision bonus can read. */
export interface PrecisionInput {
  e: number
  apAlt: number
  /** Total ascent losses, m/s. */
  losses: number
  inclinationDeg: number
  /** Goal inclination, deg (null: none required). */
  goalInclinationDeg: number | null
  /** Goal apoapsis altitude, m. */
  goalApoapsis: number
  /** Argument of periapsis off the goal, deg (null: no ω goal). */
  argpErrorDeg?: number | null
  /** Closest pass, m (null: none yet). */
  passMiss?: number | null
  /** Prediction error, s (null: none). */
  predictError?: number | null
  /** Δv spent over the ideal transfer for the route flown, % (null: not a transfer level). */
  dvOverIdealPct?: number | null
  /** Slot: |longitude − slot| at the end, deg (null: not a slot level). */
  lonErrorDeg?: number | null
  /** Entry read-outs (null: not an entry level; splash numbers null until down). */
  entry?: { peakG: number; heatLoadPct: number; canopyG: number; splashMs: number | null; missKm: number | null } | null
  /** Landing read-outs (null: not a landing level; each null until down). */
  landing?: { missM: number | null; landingFuelKg: number | null; touchdownMs: number | null } | null
  /** Rendezvous read-outs (null: not a rendezvous level): distance to the aim point, m; RCS propellant, kg; port offset at contact, m (null: no contact). */
  rendezvous?: { rangeM: number; fuelKg: number; lateralM: number | null } | null
  /** Voyage read-outs (null: not a voyage): Δv spent (m/s), departure C3 over the window's least (%), perihelion after a flyby (AU). */
  voyage?: { dvSpent: number; c3OverMinPct: number | null; perihelionAu: number | null } | null
  /** Act VIII read-outs (null: not an Act VIII level; each null until measured). */
  real?: { ssoIncErrorDeg: number | null; ssoStar3: number | null; argpDriftDegYr: number | null; otherPhaseYears: number | null; ceilingErrorKm: number | null } | null
  /** 10.1: Stage 2 propellant short of 2 t at the end, kg (null: not 10.1). */
  heavy?: { s2ShortKg: number } | null
  /** Lander read-outs (Act VII; null: not a lander level): battery used by touchdown, % (null: not down, or no battery); propellant burned, kg (null: not down / not holding). */
  lander?: { batteryPct: number | null; propellantKg: number | null } | null
  /** Acts IX–X read-outs (null: not a field level). */
  field?: Partial<Record<FieldMetric, number>> | null
  /** Act XI read-outs (null: not an Act XI level): the payload short of the level's mass, kg (null: no such test). */
  strange?: { payloadShortKg: number | null; s2MarkShortKg: number | null } | null
}

export function precisionValue(metric: PrecisionMetric, x: PrecisionInput): number {
  switch (metric) {
    case 'e':
      return x.e
    case 'apAltKm':
      return x.apAlt / 1000
    case 'lossesKmS':
      return x.losses / 1000
    case 'incErrorDeg':
      return x.goalInclinationDeg === null ? 0 : Math.abs(x.inclinationDeg - x.goalInclinationDeg)
    case 'apErrorKm':
      return Math.abs(x.apAlt - x.goalApoapsis) / 1000
    case 'argpErrorDeg':
      return x.argpErrorDeg ?? Infinity
    case 'passMissKm':
      return x.passMiss === null || x.passMiss === undefined ? Infinity : x.passMiss / 1000
    case 'predictErrorS':
      return x.predictError === null || x.predictError === undefined ? Infinity : Math.abs(x.predictError)
    case 'dvOverIdealPct':
      return x.dvOverIdealPct === null || x.dvOverIdealPct === undefined ? Infinity : x.dvOverIdealPct
    case 'lonErrorDeg':
      return x.lonErrorDeg === null || x.lonErrorDeg === undefined ? Infinity : x.lonErrorDeg
    case 'peakG':
      return x.entry ? x.entry.peakG : Infinity
    case 'heatLoadPct':
      return x.entry ? x.entry.heatLoadPct : Infinity
    case 'canopyG':
      return x.entry ? x.entry.canopyG : Infinity
    case 'splashMs':
      return x.entry?.splashMs ?? Infinity
    case 'missKm':
      return x.entry?.missKm ?? Infinity
    case 'missM':
      return x.landing?.missM ?? Infinity
    case 'landingFuelKg':
      return x.landing?.landingFuelKg ?? Infinity
    case 'touchdownMs':
      return x.landing?.touchdownMs ?? Infinity
    case 'rangeM':
      return x.rendezvous?.rangeM ?? Infinity
    case 'rcsFuelKg':
      return x.rendezvous?.fuelKg ?? Infinity
    case 'lateralM':
      return x.rendezvous?.lateralM ?? Infinity
    case 'dvSpentKmS':
      return x.voyage ? x.voyage.dvSpent / 1000 : Infinity
    case 'c3OverMinPct':
      return x.voyage?.c3OverMinPct ?? Infinity
    case 'perihelionAu':
      return x.voyage?.perihelionAu ?? Infinity
    case 'ssoIncErrorDeg':
    case 'ssoStar3':
    case 'argpDriftDegYr':
    case 'otherPhaseYears':
    case 'ceilingErrorKm':
      return x.real?.[metric] ?? Infinity
    case 's2ShortKg':
      return x.heavy ? x.heavy.s2ShortKg : Infinity
    case 'batteryPct':
      return x.lander?.batteryPct ?? Infinity
    case 'propellantKg':
      return x.lander?.propellantKg ?? Infinity
    case 'dvOverBestPct':
    case 'trimDvMs':
    case 'lowEnergy':
    case 'insideCriticalPct':
    case 'radiusOverCriticalPct':
    case 'transferDays':
    case 'slotErrorDeg':
    case 'dockMs':
    case 'apoErrorPct':
    case 'tourDvMs':
      return x.field?.[metric] ?? Infinity
    case 'payloadShortKg':
      return x.strange?.payloadShortKg ?? Infinity
    case 's2MarkShortKg':
      return x.strange?.s2MarkShortKg ?? Infinity
  }
}

export interface PrecisionResult {
  label: string
  metric: PrecisionMetric
  value: number
  max: number
  met: boolean
}

export function checkPrecision(p: Precision, x: PrecisionInput): PrecisionResult {
  const value = precisionValue(p.metric, x)
  return { label: p.label, metric: p.metric, value, max: p.max, met: Number.isFinite(value) && value < p.max }
}

export interface StarInput {
  goalMet: boolean
  /** (Δv left − Δv to goal) / Need at the end. */
  margin: number
  skipped: number
  precisionMet: boolean
  /** Replaces the Δv-margin test for ★★ (a prediction level flies no burn: ★★ is a closer prediction). */
  secondMet?: boolean
}

export interface StarResult {
  stars: 0 | 1 | 2 | 3
  /** Each criterion on its own, for the debrief checklist. */
  criteria: { goal: boolean; margin: boolean; precision: boolean }
}

export function starsFor(x: StarInput): StarResult {
  const goal = x.goalMet
  const margin = x.secondMet ?? x.margin >= STAR2_MARGIN
  const precision = x.skipped === 0 && x.precisionMet
  const stars = !goal ? 0 : !margin ? 1 : !precision ? 2 : 3
  return { stars, criteria: { goal, margin, precision } }
}
