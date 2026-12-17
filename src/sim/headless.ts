/**
 * Headless autopilot flight: ignite, fly the gravity turn, stage, coast,
 * circularize. Used by the CLI script and by the flight test.
 */
import { createAutopilotMemory, autopilotStep, DEFAULT_AUTOPILOT, type AutopilotSettings } from './autopilot'
import { DEG, DT } from './constants'
import { Simulation, type SimOptions } from './simulation'
import { len3 } from './vec3'
import { buildVehicle, DEFAULT_VEHICLE, type VehicleConfig } from './vehicle'

export interface FlightSample {
  t: number
  alt: number
  speed: number
  apAlt: number
  peAlt: number
  pitch: number
  alpha: number
  qAlpha: number
  q: number
  incDeg: number
  mass: number
}

export interface FlightResult {
  sim: Simulation
  /** Why the run stopped. */
  outcome: 'orbit' | 'crash' | 'out-of-fuel' | 'timeout'
  samples: FlightSample[]
}

export function flyToOrbit(
  opts: {
    vehicle?: VehicleConfig
    autopilot?: Partial<AutopilotSettings>
    sim?: SimOptions
    maxTime?: number
    sampleEvery?: number
  } = {},
): FlightResult {
  const sim = new Simulation(buildVehicle(opts.vehicle ?? DEFAULT_VEHICLE), opts.sim)
  const set: AutopilotSettings = {
    ...DEFAULT_AUTOPILOT,
    targetInclination: sim.inclination,
    ...opts.autopilot,
  }
  const mem = createAutopilotMemory()
  const maxTime = opts.maxTime ?? 4_000
  const sampleEvery = opts.sampleEvery ?? 10
  const samples: FlightSample[] = []

  sim.ignite()
  let nextSample = 0
  let outcome: FlightResult['outcome'] = 'timeout'
  while (sim.state.t < maxTime) {
    autopilotStep(sim, set, mem)
    sim.step(DT)
    if (sim.state.t >= nextSample) {
      const el = sim.elements()
      samples.push({
        t: sim.met,
        alt: sim.altitude,
        speed: len3(sim.state.v),
        apAlt: el.apAlt,
        peAlt: el.peAlt,
        pitch: sim.state.attitude.pitch / DEG,
        alpha: sim.state.attitude.alpha / DEG,
        qAlpha: sim.qAlpha(),
        q: sim.dynamicPressure(),
        incDeg: el.inc / DEG,
        mass: sim.mass(),
      })
      nextSample += sampleEvery
    }
    if (sim.state.crashed) {
      outcome = 'crash'
      break
    }
    if (mem.phase === 'done') {
      outcome = 'orbit'
      break
    }
    if (sim.remainingDeltaV().total <= 0 && sim.thrust() === 0 && !sim.state.landed) {
      outcome = 'out-of-fuel'
      break
    }
  }
  return { sim, outcome, samples }
}
