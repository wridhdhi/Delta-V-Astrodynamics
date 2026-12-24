/**
 * Act V hardware on Relay-1: translation RCS quads and a docking port.
 * Pure data and small helpers; the force itself acts in the Simulation.
 */
import { LAYOUT } from './layout'

export const RCS = {
  /** Four quads round the satellite, four 440 N monoprop thrusters in each. */
  quads: 4,
  perQuad: 4,
  thrust: 440,
  /** Hydrazine from the satellite's own tank, Isp 220 s. */
  isp: 220,
  /**
   * Force along each body axis, N: along the axis (±y) one thruster in each
   * quad fires (4 × 440 N); across it (±x, ±z) the two quads on that side (2 × 440 N).
   */
  axial: 4 * 440,
  lateral: 2 * 440,
  /** Sixteen thrusters, valves and lines, kg. */
  dryMass: 60,
} as const

/** Body-frame force capability per axis (x, y = the axis, z), N. */
export const RCS_AXIS_FORCE: readonly [number, number, number] = [RCS.lateral, RCS.axial, RCS.lateral]

export const DOCK = {
  /** Probe-and-drogue docking port on Relay-1's top face, kg. */
  mass: 40,
  /** Station of the port's face above the vehicle reference point (the sim position), m. */
  portStation: LAYOUT.payload.top + 0.4,
  /** Contact limits: closing speed (m/s), lateral offset (m), misalignment (deg). */
  closingMin: 0.03,
  closingMax: 0.15,
  lateralMax: 0.1,
  angleMaxDeg: 2,
} as const
