/**
 * The booster's way home (Act IV · 4.4), as its flight computer flies it:
 *
 *  1. Flip: turn to point the engines away from the pad (the nose toward it).
 *  2. Boostback on three engines: thrust along the line from where the
 *     booster would now come down (the impact point, predicted with drag and
 *     the entry burn still to come) to the pad, a little above the horizon,
 *     until that point reaches the pad.
 *  3. Turn tail first and coast up and over.
 *  4. Entry burn on three engines below 55 km, against the airflow, down to
 *     900 m/s: it takes the edge off the heating and the loads.
 *  5. Fall tail first; the grid fins tilt a little of the drag into lift to
 *     walk the impact point onto the pad.
 *  6. Landing burn on three engines from the altitude the player planned:
 *     throttle for the deceleration that stops it at the ground,
 *     a = (v² − v_t²)/2h + g − drag/m, and tilt to null the miss
 *     (zero-effort-miss steering). It cannot hover: lit too high it stops in
 *     mid-air and falls; lit too low even full thrust cannot stop it.
 */
import { BOOSTER, BOOSTER_CDA, predictDescent, type DescentPrediction } from './booster'
import { density, ispAt, pressureRatio } from './atmosphere'
import { DEG, G0 } from './constants'
import type { Simulation } from './simulation'
import { angle3, dot3, len3, normalize3, reject3, rotateZ3, vec3, type Vec3 } from './vec3'

export type BoosterPhase = 'flip' | 'boostback' | 'coast' | 'entry' | 'descent' | 'landing' | 'down' | 'done'

export interface BoosterGuidanceMemory {
  phase: BoosterPhase
  /** Ground distance from the predicted impact point to the pad at the last look, m. */
  lastMiss: number
  /** The latest impact prediction and when it was made (sim s). */
  prediction: DescentPrediction | null
  predictedAt: number
}

export function createBoosterMemory(): BoosterGuidanceMemory {
  return { phase: 'flip', lastMiss: Infinity, prediction: null, predictedAt: -Infinity }
}

/** The boostback ends when the impact point is this close to the pad, m. */
const BOOSTBACK_DONE = 50
/** Boostback thrust points this far above the horizon. */
const BOOSTBACK_PITCH = 10 * DEG
/** The flip is done (the boostback may light) once the axis is this close to its direction. */
const FLIP_DONE = 5 * DEG
/** Impact predictions while coasting are refreshed this often, s. */
const PREDICT_EVERY = 0.5
/** Boostback: predictions this often while the miss is over FINE_MISS (m), every step inside it. */
const COARSE_EVERY = 0.2
const FINE_MISS = 30_000
/** The fins ask for full lift when the impact point is this far off the pad, m, and in proportion below. */
const FIN_FULL_MISS = 2_000
/** Landing burn: speed aimed for at the ground, m/s; most tilt off vertical for the divert. */
const TOUCH_SPEED = 1
const MAX_TILT = 15 * DEG
/** Time to go under which the divert only nulls the drift, s. */
const FINAL_S = 4
/** The boostback is throttled to keep the booster's acceleration under this, g (nine engines on a near-empty stage pull ten). */
export const BOOSTBACK_G = 5

/** Three engines' worth of Stage 1 (what each burn lights). */
function burnEngines(sim: Simulation, kind: 'boostback' | 'entry' | 'landing') {
  const spec = sim.spec.s1
  const share = BOOSTER.engines[kind] / spec.engineCount
  return { thrustVac: spec.thrustVac * share, ispSl: spec.engine.ispSl, ispVac: spec.engine.ispVac, mdot: spec.mdot * share }
}

/** Where the booster comes down from here (drag, and the entry burn if it is still to come). */
export function predictImpact(sim: Simulation, withEntry: boolean, dt = 0.5): DescentPrediction {
  const s = sim.state
  return predictDescent(s.r, s.v, s.t, sim.mass(), s.stages.s1.fuel, {
    mu: sim.env.mu,
    w: sim.env.rotationRate,
    atmosphere: sim.env.atmosphere,
    entry: withEntry ? burnEngines(sim, 'entry') : null,
    dt,
  })
}

/**
 * The pad relative to a predicted impact point: the vector from that point to
 * the pad, carried to the booster's position and laid flat on its local
 * horizon (inertial, m), and the ground distance between the two, m.
 */
export function missToPad(sim: Simulation, p: DescentPrediction): { toPad: Vec3; miss: number } {
  const pad = sim.padPosition(0)
  const e: Vec3 = [pad[0] - p.fixed[0], pad[1] - p.fixed[1], pad[2] - p.fixed[2]]
  const miss = len3(e)
  rotateZ3(e, sim.env.rotationRate * sim.state.t, e)
  const up = normalize3(sim.state.r)
  return { toPad: reject3(e, up), miss }
}

/** The booster's landing burn this far up, m: the plan's, or 0 (never) when none is set. */
export interface BoosterSettings {
  landingAlt: number
}

/** One step of the way home. Call before sim.step() while the booster flies alone. */
export function boosterStep(sim: Simulation, set: BoosterSettings, g: BoosterGuidanceMemory): void {
  const s = sim.state
  const b = s.booster
  if (!b.active || s.crashed) return
  if (b.landed) {
    g.phase = 'done'
    return
  }
  const up = normalize3(s.r)
  const vAir = sim.relativeVelocity()
  const speed = len3(vAir)
  const falling = dot3(vAir, up) < 0
  const alt = sim.altitude
  // Tail first: the axis (nose) points against the airflow, the engines into it.
  const tailFirst: Vec3 = speed > 1 ? [-vAir[0] / speed, -vAir[1] / speed, -vAir[2] / speed] : up
  const refresh = (withEntry: boolean) => {
    if (!g.prediction || s.t - g.predictedAt >= PREDICT_EVERY) {
      g.prediction = predictImpact(sim, withEntry)
      g.predictedAt = s.t
    }
    return missToPad(sim, g.prediction)
  }
  const boostbackDir = (toPad: Vec3): Vec3 => {
    const h = normalize3(toPad, vec3(), [-tailFirst[0], -tailFirst[1], -tailFirst[2]])
    const c = Math.cos(BOOSTBACK_PITCH), sn = Math.sin(BOOSTBACK_PITCH)
    return normalize3([c * h[0] + sn * up[0], c * h[1] + sn * up[1], c * h[2] + sn * up[2]])
  }

  switch (g.phase) {
    case 'flip': {
      const { toPad } = refresh(true)
      const d = boostbackDir(toPad)
      sim.setTargetDirection(d)
      if (angle3(sim.axis(), d) < FLIP_DONE) {
        sim.startBoosterBurn('boostback')
        g.phase = 'boostback'
        g.lastMiss = Infinity
      }
      return
    }
    case 'boostback': {
      // The impact point runs toward the pad at kilometres a second: fresh every step on the last stretch.
      if (!g.prediction || g.lastMiss < FINE_MISS || s.t - g.predictedAt >= COARSE_EVERY - 1e-9) {
        g.prediction = predictImpact(sim, true)
        g.predictedAt = s.t
      }
      const { toPad, miss } = missToPad(sim, g.prediction)
      // While the ullage thrusters settle the propellant nothing moves the impact point yet.
      const lit = sim.isBurning('s1')
      // Done on the pad, or once the miss clearly grows again (the closest this burn can bring it is behind).
      if (s.stages.s1.fuel <= sim.residual('s1') || (lit && (miss < BOOSTBACK_DONE || miss > g.lastMiss + 200 + 0.01 * g.lastMiss))) {
        sim.endBoosterBurn()
        g.phase = 'coast'
        return
      }
      if (lit) g.lastMiss = Math.min(g.lastMiss, miss)
      sim.setTargetDirection(boostbackDir(toPad))
      const e = burnEngines(sim, 'boostback')
      sim.setThrottle((BOOSTBACK_G * G0 * sim.mass()) / (e.mdot * G0 * e.ispVac))
      return
    }
    case 'coast': {
      sim.setTargetDirection(tailFirst)
      if (falling && alt < BOOSTER.entryAlt) {
        if (speed > BOOSTER.entrySpeed && sim.startBoosterBurn('entry')) g.phase = 'entry'
        else g.phase = 'descent'
      }
      return
    }
    case 'entry': {
      sim.setTargetDirection(tailFirst)
      if (speed <= BOOSTER.entrySpeed || s.stages.s1.fuel <= sim.residual('s1') || b.burn !== 'entry') {
        sim.endBoosterBurn()
        g.prediction = null
        g.phase = 'descent'
      }
      return
    }
    case 'descent': {
      sim.setTargetDirection(tailFirst)
      const { toPad, miss } = refresh(false)
      const k = (BOOSTER.finLD * Math.min(1, miss / FIN_FULL_MISS)) / Math.max(1e-9, len3(toPad))
      sim.setFins([toPad[0] * k, toPad[1] * k, toPad[2] * k])
      if (falling && alt <= set.landingAlt) {
        sim.setFins([0, 0, 0])
        if (sim.startBoosterBurn('landing')) g.phase = 'landing'
      }
      return
    }
    case 'landing': {
      if (b.burn !== 'landing') {
        g.phase = 'down'
        return
      }
      landingBurn(sim, up, vAir)
      return
    }
    case 'down':
    case 'done':
      sim.setTargetDirection(speed > 1 && falling ? tailFirst : up)
      return
  }
}

/**
 * Hoverslam guidance, once per step: the throttle that brings the speed to
 * TOUCH_SPEED at the ground, and a tilt that nulls the miss and the drift
 * (zero-effort-miss: a = 6·Δr/t² − 4·v/t, t = 2h/|v_z|).
 */
function landingBurn(sim: Simulation, up: Vec3, vAir: Vec3) {
  const s = sim.state
  const h = Math.max(0.1, sim.altitude)
  const vz = dot3(vAir, up)
  const vh = reject3(vAir, up)
  const toPad = reject3(sim.padPosition(s.t).map((x, i) => x - s.r[i]!) as Vec3, up)
  const tgo = Math.min(30, Math.max(0.5, (2 * h) / Math.max(1, -vz)))
  // In the last seconds only the drift is nulled: the legs need it gone more than the last metres of miss.
  const kPos = tgo > FINAL_S ? 6 / (tgo * tgo) : 0
  const kVel = tgo > FINAL_S ? 4 / tgo : 2 / Math.max(1, tgo)
  const aLat: Vec3 = [0, 0, 0]
  for (let i = 0; i < 3; i++) aLat[i] = kPos * toPad[i]! - kVel * vh[i]!
  const m = sim.mass()
  const speed = len3(vAir)
  const dragUp = speed > 1e-6 ? ((0.5 * density(h) * BOOSTER_CDA * speed * speed) / m) * (-vz / speed) : 0
  const gl = sim.env.mu / (len3(s.r) ** 2)
  const aVert = Math.max(0, (vz * vz - TOUCH_SPEED * TOUCH_SPEED) / (2 * h) + gl - dragUp)
  const lat = len3(aLat)
  // Upright for the legs: the tilt allowed closes down over the last 200 m.
  const tiltMax = h > 200 ? MAX_TILT : 3 * DEG + ((MAX_TILT - 3 * DEG) * h) / 200
  const latMax = Math.tan(tiltMax) * Math.max(aVert, gl)
  if (lat > latMax) for (let i = 0; i < 3; i++) aLat[i] = (aLat[i]! * latMax) / lat
  const a = Math.hypot(aVert, Math.min(lat, latMax))
  const e = burnEngines(sim, 'landing')
  const Tfull = e.mdot * G0 * ispAt(e.ispSl, e.ispVac, sim.env.atmosphere ? pressureRatio(h) : 0)
  sim.setThrottle((m * a) / Tfull)
  sim.setTargetDirection(normalize3([aVert * up[0] + aLat[0]!, aVert * up[1] + aLat[1]!, aVert * up[2] + aLat[2]!], vec3(), up))
}
