/**
 * Act VII: the ground's look. The limb is a triangle fan (LanderScene); this
 * material shades it so it reads as ground: the body's colour, brighter on
 * the day side and a sunlit rim along the surface, darkening with depth below
 * it, and the dotted local grid the Earth shows round the pad (minor dots,
 * major lines every ten, heavier every hundred), fixed to the body so it
 * slides past as the craft flies.
 *
 * Each pixel's place is rebuilt from gl_FragCoord about the point under the
 * craft (small numbers), not interpolated across the fan's huge triangles,
 * so the grid holds still to the pixel at the closest zoom. One draw call.
 */
import * as THREE from 'three'
import type { Vec3 } from '@/sim/vec3'
import { text } from '@/styles/tokens'
import { GRATICULE_GLSL } from './globeGlsl'
import { hexToGlsl } from './rocketParts'
import { gridMinor, view } from './view'

/** The Sun stands this far left (west) of the local vertical at the site (as lightFromCamera lights the craft), rad. */
const SUN_FROM_UP = Math.atan2(0.6, 0.9)

export function makeGroundMaterial(hex: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uRes: { value: new THREE.Vector2(1, 1) },
      uM: { value: 1 },
      uRight: { value: new THREE.Vector3(1, 0, 0) },
      uUp: { value: new THREE.Vector3(0, 1, 0) },
      uFoot: { value: new THREE.Vector3() },
      uVert: { value: new THREE.Vector3(0, 1, 0) },
      uEast: { value: new THREE.Vector3(1, 0, 0) },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uR: { value: 1 },
      uPhase: { value: 0 },
      uMinor: { value: 1 },
      uDeep: { value: 1 },
    },
    vertexShader: /* glsl */ `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec2 uRes;
      uniform float uM;
      uniform vec3 uRight;
      uniform vec3 uUp;
      uniform vec3 uFoot;
      uniform vec3 uVert;
      uniform vec3 uEast;
      uniform vec3 uSun;
      uniform float uR;
      uniform float uPhase;
      uniform float uMinor;
      uniform float uDeep;
      const vec3 BASE = vec3(${hexToGlsl(hex)});
      const vec3 INK = vec3(${hexToGlsl(text.ink)});
      ${GRATICULE_GLSL}
      void main() {
        // The pixel in the world frame (the view's centre at the origin, the camera looking along z).
        vec2 f = gl_FragCoord.xy - 0.5 * uRes;
        vec3 q = (uRight * f.x + uUp * f.y) * uM - uFoot;
        float qv = dot(q, uVert);
        vec3 a = q + uR * uVert;
        float ra = length(a);
        // Depth below the surface (m; written so it keeps its digits next to the surface) and the
        // distance along it (m, body-fixed, wrapped by the CPU at the heaviest grid spacing).
        float dep = -(dot(q, q) + 2.0 * uR * qv) / (ra + uR);
        float s = uPhase + uR * atan(dot(q, uEast), uR + qv);
        float lam = dot(a / ra, uSun);
        vec3 col = BASE * (0.7 + 0.36 * smoothstep(-0.25, 0.65, lam));
        col *= 1.0 - 0.14 * smoothstep(0.0, uDeep, dep);
        float wd = fwidth(dep);
        float ws = fwidth(s);
        col = mix(col, vec3(1.0), 0.3 * smoothstep(0.0, 0.5, lam) * (1.0 - smoothstep(1.0 * wd, 2.5 * wd, dep)));
        float mn = uMinor, mj = 10.0 * uMinor, sp = 100.0 * uMinor;
        float lMin = max(dotted(s, ws, mn, dep, wd, 0.25 * mn), dotted(dep, wd, mn, s, ws, 0.25 * mn)) * clear(s, dep, mn);
        float lMaj = max(gridLine(s, mj), gridLine(dep, mj)) * clear(s, dep, mj);
        float lSup = max(gridLine(s, sp), gridLine(dep, sp)) * clear(s, dep, sp);
        float lg = max(max(0.2 * lMin, 0.08 * lMaj), 0.14 * lSup);
        col = mix(col, INK, lg * (1.0 - 0.6 * smoothstep(0.5 * uDeep, 3.0 * uDeep, dep)));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
}

const size = new THREE.Vector2()

/**
 * The Sun's direction for a flight (inertial, unit, in the flight plane):
 * up and to the left (west) of the local vertical at `r` (east to the right).
 * The lander levels put the site, the entry point and the pad on +x at the
 * start, so the Sun is set from there: morning light where the craft comes down.
 */
export function groundSun(r: Readonly<Vec3>, out: Vec3): Vec3 {
  const n = Math.hypot(r[0], r[1]) || 1
  const ux = r[0] / n, uy = r[1] / n
  const c = Math.cos(SUN_FROM_UP), s = Math.sin(SUN_FROM_UP)
  // Left of up: up·cos − east·sin, with east = (−uy, ux).
  out[0] = ux * c + uy * s
  out[1] = uy * c - ux * s
  out[2] = 0
  return out
}

/**
 * This frame's uniforms: the craft at `r` (inertial, m) over a body of
 * radius `R` turning at `rate` rad/s, at time `t`; `sun` from groundSun.
 */
export function updateGround(mat: THREE.ShaderMaterial, gl: THREE.WebGLRenderer, r: Readonly<Vec3>, R: number, rate: number, t: number, sun: Readonly<Vec3>) {
  const u = mat.uniforms
  gl.getDrawingBufferSize(size)
  ;(u.uRes!.value as THREE.Vector2).copy(size)
  u.uM!.value = (2 * view.H) / Math.max(1, size.y)
  ;(u.uRight!.value as THREE.Vector3).set(view.right[0], view.right[1], view.right[2])
  ;(u.uUp!.value as THREE.Vector3).set(view.up[0], view.up[1], view.up[2])
  const n = Math.hypot(r[0], r[1]) || 1
  const ux = r[0] / n, uy = r[1] / n
  ;(u.uFoot!.value as THREE.Vector3).set(R * ux - view.anchor[0], R * uy - view.anchor[1], -view.anchor[2])
  ;(u.uVert!.value as THREE.Vector3).set(ux, uy, 0)
  ;(u.uEast!.value as THREE.Vector3).set(-uy, ux, 0)
  ;(u.uSun!.value as THREE.Vector3).set(sun[0], sun[1], sun[2])
  u.uR!.value = R
  const minor = gridMinor(view.mPerPx)
  const period = 100 * minor
  const along = R * (Math.atan2(uy, ux) - rate * t)
  u.uPhase!.value = ((along % period) + period) % period
  u.uMinor!.value = minor
  u.uDeep!.value = view.H
}
