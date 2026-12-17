/**
 * Ground track: where an orbit passes over the turning Earth.
 *
 * The orbit is fixed in inertial space (two-body); the Earth turns under it
 * at ω. A point on the ground at Earth-fixed latitude φ, longitude λ sits at
 * inertial longitude λ + ω·t (the sites are on the prime meridian at t = 0).
 * Pure TypeScript; every number comes from Kepler's equation.
 */
import { DEG, R_EARTH } from '@/sim/constants'
import { elementsFromState, meanFromTrue, meanMotion, propagateKepler, stateOnOrbit, trueFromMean } from '@/sim/orbit'
import type { Vec3 } from '@/sim/vec3'

export interface GroundPoint {
  latitudeDeg: number
  longitudeDeg: number
}

/** Earth-fixed unit vector of a ground point. */
function groundUnit(g: GroundPoint): Vec3 {
  const la = g.latitudeDeg * DEG, lo = g.longitudeDeg * DEG
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]
}

/** Earth-fixed direction of inertial position r at time t (Earth turned by ω·t). */
function earthFixed(r: Readonly<Vec3>, t: number, omega: number, out: Vec3): Vec3 {
  const c = Math.cos(omega * t), s = Math.sin(omega * t)
  const x = c * r[0] + s * r[1], y = -s * r[0] + c * r[1], z = r[2]
  const n = Math.hypot(x, y, z) || 1
  out[0] = x / n
  out[1] = y / n
  out[2] = z / n
  return out
}

const tmp: Vec3 = [0, 0, 0]

/** Great-circle distance on the ground, m, from the point under inertial r at time t to g. */
export function groundDistance(r: Readonly<Vec3>, t: number, g: GroundPoint, omega: number): number {
  const u = earthFixed(r, t, omega, tmp)
  const k = groundUnit(g)
  const cx = u[1] * k[2] - u[2] * k[1], cy = u[2] * k[0] - u[0] * k[2], cz = u[0] * k[1] - u[1] * k[0]
  return Math.atan2(Math.hypot(cx, cy, cz), u[0] * k[0] + u[1] * k[1] + u[2] * k[2]) * R_EARTH
}

/** Earth-fixed latitude and longitude under inertial r at time t, deg (longitude in (−180, 180]). */
export function subSatellitePoint(r: Readonly<Vec3>, t: number, omega: number): GroundPoint {
  const u = earthFixed(r, t, omega, tmp)
  return { latitudeDeg: Math.asin(Math.max(-1, Math.min(1, u[2]))) / DEG, longitudeDeg: Math.atan2(u[1], u[0]) / DEG }
}

/** The closest approach of the ground track to a site within a time window. */
export interface Pass {
  /** Sim time of closest approach, s. */
  t: number
  /** Ground distance then, m. */
  distance: number
  /** Which side the track passes: +1 east of the site, −1 west. */
  side: 1 | -1
  /** True when the closest approach falls strictly inside the window (not at an edge). */
  inside: boolean
}

/**
 * Closest pass over `site` between sim times t1 and t2, following the Kepler
 * orbit through (r, v) at time t0. Scans every `step` seconds, then refines
 * by golden-section search. Null for an open orbit.
 */
export function closestPass(
  r: Readonly<Vec3>,
  v: Readonly<Vec3>,
  t0: number,
  t1: number,
  t2: number,
  site: GroundPoint,
  mu: number,
  omega: number,
  step = 10,
): Pass | null {
  const el = elementsFromState(r, v, mu)
  if (!(el.e < 1) || !(el.a > 0) || t2 <= t1) return null
  const n = meanMotion(el.a, mu)
  const M0 = meanFromTrue(el.nu, el.e)
  const p = (el.h * el.h) / mu
  const rr: Vec3 = [0, 0, 0], vv: Vec3 = [0, 0, 0]
  const dist = (t: number) => {
    stateOnOrbit(p, el.e, el.pHat, el.qHat, trueFromMean(M0 + n * (t - t0), el.e), mu, rr, vv)
    return groundDistance(rr, t, site, omega)
  }
  const count = Math.max(2, Math.ceil((t2 - t1) / step))
  let best = 0, bestD = Infinity
  for (let i = 0; i <= count; i++) {
    const d = dist(t1 + ((t2 - t1) * i) / count)
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  // Golden-section refine between the neighbours of the best sample.
  let a = t1 + ((t2 - t1) * Math.max(0, best - 1)) / count
  let b = t1 + ((t2 - t1) * Math.min(count, best + 1)) / count
  const g = (Math.sqrt(5) - 1) / 2
  let c = b - g * (b - a), d = a + g * (b - a)
  let fc = dist(c), fd = dist(d)
  for (let i = 0; i < 40 && b - a > 1e-3; i++) {
    if (fc < fd) {
      b = d
      d = c
      fd = fc
      c = b - g * (b - a)
      fc = dist(c)
    } else {
      a = c
      c = d
      fc = fd
      d = a + g * (b - a)
      fd = dist(d)
    }
  }
  const t = (a + b) / 2
  const distance = dist(t)
  const sub = subSatellitePoint(rr, t, omega)
  const dLon = ((sub.longitudeDeg - site.longitudeDeg + 540) % 360) - 180
  const edge = Math.min(t - t1, t2 - t) < 1
  return { t, distance, side: dLon >= 0 ? 1 : -1, inside: !edge }
}

/** Signed miss, m: + east of the site, − west. */
export function signedMiss(pass: Pass): number {
  return pass.side * pass.distance
}

/**
 * Phasing for a pass: the along-track Δv (m/s, + prograde) of an impulsive
 * burn at time tb that puts the closest approach in the window right over
 * the site. A longer period arrives later, when the Earth has turned the
 * site further east under the orbit, so the track lands further west.
 * Searches −maxDv..+maxDv; null when no burn in that range does it.
 */
export function solvePhasingDv(
  r: Readonly<Vec3>,
  v: Readonly<Vec3>,
  t0: number,
  tb: number,
  t1: number,
  t2: number,
  site: GroundPoint,
  mu: number,
  omega: number,
  maxDv = 200,
): number | null {
  const rb: Vec3 = [0, 0, 0], vb: Vec3 = [0, 0, 0]
  if (!propagateKepler(r, v, tb - t0, mu, rb, vb)) return null
  const speed = Math.hypot(vb[0], vb[1], vb[2])
  const vk: Vec3 = [0, 0, 0]
  const miss = (dv: number): number | null => {
    const k = (speed + dv) / speed
    vk[0] = vb[0] * k
    vk[1] = vb[1] * k
    vk[2] = vb[2] * k
    const pass = closestPass(rb, vk, tb, t1, t2, site, mu, omega)
    return pass && pass.inside ? signedMiss(pass) : null
  }
  // Scan out from zero for the smallest burn whose miss changes sign.
  const STEP = 2
  let best: number | null = null
  for (const dir of [1, -1]) {
    let prev = miss(0)
    for (let dv = STEP; dv <= maxDv; dv += STEP) {
      const x = dir * dv
      const m = miss(x)
      if (prev !== null && m !== null && Math.sign(prev) !== Math.sign(m) && Math.abs(prev - m) < 500_000) {
        // Bisect between x − dir·STEP and x.
        let lo = x - dir * STEP, hi = x, mlo = prev
        for (let i = 0; i < 50; i++) {
          const mid = (lo + hi) / 2
          const mm = miss(mid)
          if (mm === null) break
          if (Math.sign(mm) === Math.sign(mlo)) {
            lo = mid
            mlo = mm
          } else hi = mid
        }
        const root = (lo + hi) / 2
        if (best === null || Math.abs(root) < Math.abs(best)) best = root
        break
      }
      prev = m
    }
  }
  return best
}

/**
 * Local solar time at a site, hours (0–24), with the Sun fixed in the
 * inertial frame at right ascension `sunRaDeg` on the equator (an equinox;
 * the Sun's own drift, ~1°/day, is left out over a flight of hours).
 */
export function localSolarHour(site: GroundPoint, t: number, omega: number, sunRaDeg: number): number {
  const siteRa = site.longitudeDeg + (omega * t) / DEG
  return (((12 + (siteRa - sunRaDeg) / 15) % 24) + 24) % 24
}
