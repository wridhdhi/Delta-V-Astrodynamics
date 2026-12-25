/**
 * A body away from the Earth Launch view (Acts VI, IX, X and 10.1): a
 * ray-cast sphere on a camera-facing quad, the same method and graticule as
 * the Earth's Planet, generalised to any centre, radius and colour.
 *  - A planet or moon: clay tinted by its body colour, lit from its star
 *    (or from the screen's upper left when there is none), a body-fixed
 *    graticule once it is big on screen, a pale rim (or, for the Earth with
 *    the halo setting on, the blue atmosphere shell). The Earth keeps the
 *    white clay of Acts I–V.
 *  - A star: a limb-darkened disc in its colour and a soft glow.
 * The quad covers only the body and its glow (the whole screen once the body
 * fills it). The sphere writes depth, so orbit lines pass behind it.
 * One draw call per body.
 *
 * Orthographic rays o + s·d meet the sphere |x − c| = R where
 *   s² + 2Bs + A = 0,  A = |o|² − 2 o·c + K,  B = d·o − d·c,
 * with K = |c|² − R² and d·c computed in float64 on the CPU (see Planet).
 */
import * as THREE from 'three'
import { useSettings } from '@/store/settings'
import { text } from '@/styles/tokens'
import { BODIES, type BodyId } from '@/sim/bodies'
import type { Vec3 } from '@/sim/vec3'
import { GRATICULE_GLSL } from './globeGlsl'
import { hexToGlsl } from './rocketParts'
import { sky } from './skyState'
import { smoothstep, view } from './view'

/** Smallest drawn radius, px: a planet or moon, and a star. */
export const GLOBE_MIN_PX = 5
export const STAR_MIN_PX = 7
/** Glow beyond the limb, px (at least): a plain rim, the Earth's halo shell, a star's corona. */
const RIM_PX = 10
const HALO_PX = 28
const STAR_GLOW_PX = 26
/** The Earth's air, true thickness for the rim and the halo shell, m. */
const EARTH_GLOW_M = 80_000
const EARTH_HALO_M = 120_000
/** Earth clay, as in Planet: night and day shades. */
const EARTH_NIGHT = new THREE.Color(0.788, 0.804, 0.831)
const EARTH_HALO = new THREE.Color(0.36, 0.58, 0.98)

export type GlobeKind = 'earth' | 'body' | 'star'

/** How a body is drawn. */
export function globeKind(id: BodyId): GlobeKind {
  return id === 'earth' ? 'earth' : BODIES[id].star ? 'star' : 'body'
}

const vertexShader = /* glsl */ `
  varying vec3 vO;
  varying float vViewZ;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vO = w.xyz;
    vec4 vp = viewMatrix * w;
    vViewZ = vp.z;
    gl_Position = projectionMatrix * vp;
  }`

const fragmentShader = /* glsl */ `
  precision highp float;
  uniform vec3 uC;
  uniform float uK;
  uniform float uDC;
  uniform vec3 uD;
  uniform float uR;
  uniform float uMpp;
  uniform float uGlow;
  uniform vec3 uLight;
  uniform float uSpin;
  uniform float uGrid;
  uniform float uP22;
  uniform float uP32;
  uniform vec3 uDay;
  uniform vec3 uNight;
  uniform vec3 uHalo;
  // 0: a plain pale rim; 1: a coloured shell thinning outward (the Earth's halo, a star's glow).
  uniform float uShell;
  uniform float uStar;
  uniform float uSkyDark;
  varying vec3 vO;
  varying float vViewZ;
  const vec3 INK = vec3(${hexToGlsl(text.ink)});

  ${GRATICULE_GLSL}

  void main() {
    vec3 o = vO;
    float A = dot(o, o) - 2.0 * dot(o, uC) + uK;
    float B = dot(uD, o) - uDC;
    float disc = B * B - A;
    float hmin = -disc / (sqrt(max(uR * uR - disc, 0.0)) + uR);
    if (hmin > uGlow) discard;
    float aa = uMpp;
    float inDisc = 1.0 - smoothstep(-0.5 * aa, 0.5 * aa, hmin);

    vec3 col = vec3(1.0);
    float depth = 1.0;
    if (disc >= 0.0) {
      float s = -B - sqrt(disc);
      vec3 n = normalize(o + s * uD - uC);
      float facing = clamp(dot(n, -uD), 0.0, 1.0);
      if (uStar > 0.5) {
        // Limb darkening: white-hot at the centre, the star's colour at the edge.
        col = mix(uNight, uDay, pow(facing, 0.45));
      } else {
        float lit = clamp(dot(n, uLight), 0.0, 1.0);
        col = mix(uNight, uDay, smoothstep(0.1, 0.9, lit));
        float c = cos(uSpin), sn = sin(uSpin);
        vec3 e = vec3(c * n.x + sn * n.y, -sn * n.x + c * n.y, n.z);
        if (uGrid > 0.0) col = mix(col, INK, uGrid * graticule(e));
        vec3 limb = mix(uHalo, vec3(1.0), 0.3);
        col = mix(col, limb * (0.55 + 0.45 * lit), uShell * 0.6 * pow(1.0 - facing, 3.0));
        col = mix(col, INK, 0.1 * (1.0 - uShell) * (1.0 - smoothstep(0.0, aa, abs(hmin + 0.5 * aa))));
      }
      float vz = vViewZ - s;
      float ndc = uP22 * vz + uP32;
      depth = clamp(ndc * 0.5 + 0.5, 0.0, 1.0);
    }
    float plain = 1.0 - smoothstep(uGlow * 0.3, uGlow, hmin);
    float shell = exp(-3.2 * hmin / uGlow) * (1.0 - smoothstep(0.7 * uGlow, uGlow, hmin));
    float glow = hmin > 0.0 ? mix(0.75 * plain * (1.0 - 0.6 * uSkyDark), 0.95 * shell, uShell) : 0.0;
    if (disc < 0.0) col = mix(vec3(1.0), uHalo, uShell);
    gl_FragDepth = depth;
    gl_FragColor = vec4(col, inDisc + (1.0 - inDisc) * glow);
  }`

/** What a globe is drawn as. `color` is the body record's tint. */
export interface GlobeLook {
  kind: GlobeKind
  color: string
}

/** Per frame: where it is and how it is lit. */
export interface GlobeFrame {
  /** Centre, world coordinates (display frame less the anchor), display units. */
  c: Readonly<Vec3>
  /** True radius, display units (drawn at least GLOBE_MIN_PX / STAR_MIN_PX). */
  R: number
  /** Metres per display unit (1 in the metre frames; the unit length in Acts IX–X). */
  unitM: number
  /** Unit direction toward the light, world frame (null: the screen's upper left). */
  light: Readonly<Vec3> | null
  /** Body-fixed turn about display z, rad (the graticule turns with it). */
  spin: number
}

const tmp = new THREE.Vector3()

/** One body: its quad mesh and shader. Call update() every frame after the camera has moved. */
export class Globe {
  readonly mesh: THREE.Mesh
  readonly material: THREE.ShaderMaterial
  readonly look: GlobeLook
  /** Drawn radius and glow of the last frame, display units (for labels). */
  drawnR = 0

  constructor(look: GlobeLook) {
    this.look = look
    const tint = new THREE.Color(look.color)
    const day = look.kind === 'earth' ? new THREE.Color(1, 1, 1) : look.kind === 'star' ? tint.clone().lerp(new THREE.Color(1, 1, 1), 0.75) : tint.clone()
    const night = look.kind === 'earth' ? EARTH_NIGHT.clone() : look.kind === 'star' ? tint.clone().multiplyScalar(0.92) : tint.clone().multiplyScalar(0.45)
    const halo = look.kind === 'earth' ? EARTH_HALO.clone() : tint.clone()
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      depthTest: true,
      uniforms: {
        uC: { value: new THREE.Vector3() },
        uK: { value: 0 },
        uDC: { value: 0 },
        uD: { value: new THREE.Vector3(0, 0, -1) },
        uR: { value: 1 },
        uMpp: { value: 1 },
        uGlow: { value: 1 },
        uLight: { value: new THREE.Vector3(0, 1, 1) },
        uSpin: { value: 0 },
        uGrid: { value: 0 },
        uP22: { value: -1 },
        uP32: { value: 0 },
        uDay: { value: day },
        uNight: { value: night },
        uHalo: { value: halo },
        uShell: { value: look.kind === 'star' ? 1 : 0 },
        uStar: { value: look.kind === 'star' ? 1 : 0 },
        uSkyDark: { value: 0 },
      },
      vertexShader,
      fragmentShader,
    })
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -1
  }

  update(f: GlobeFrame, camera: THREE.Camera, width: number, height: number) {
    const u = this.material.uniforms
    const { kind } = this.look
    const mpp = view.mPerPx
    const R = Math.max(f.R, (kind === 'star' ? STAR_MIN_PX : GLOBE_MIN_PX) * mpp)
    this.drawnR = R
    const [cx, cy, cz] = f.c
    const cLen = Math.hypot(cx, cy, cz)
    const dx = -view.back[0], dy = -view.back[1], dz = -view.back[2]
    u.uC!.value.set(cx, cy, cz)
    u.uK!.value = (cLen - R) * (cLen + R)
    u.uDC!.value = dx * cx + dy * cy + dz * cz
    u.uD!.value.set(dx, dy, dz)
    u.uR!.value = R
    u.uMpp!.value = mpp
    u.uSkyDark!.value = sky.dark
    // Glow: the Earth's air (true thickness, or the halo shell with the setting on), a pale rim, a star's corona.
    let glow: number
    if (kind === 'earth') {
      const halo = useSettings.getState().atmosphere ? 1 : 0
      u.uShell!.value = halo
      glow = halo ? Math.max(EARTH_HALO_M / f.unitM, HALO_PX * mpp) : Math.max(EARTH_GLOW_M / f.unitM, RIM_PX * mpp)
    } else if (kind === 'star') {
      glow = Math.max(0.6 * R, STAR_GLOW_PX * mpp)
    } else {
      glow = RIM_PX * mpp
    }
    u.uGlow!.value = glow
    const { right, up, back } = view
    if (f.light) u.uLight!.value.set(f.light[0], f.light[1], f.light[2]).normalize()
    else
      u.uLight!.value
        .set(-0.3 * right[0] + 0.75 * up[0] + 0.6 * back[0], -0.3 * right[1] + 0.75 * up[1] + 0.6 * back[1], -0.3 * right[2] + 0.75 * up[2] + 0.6 * back[2])
        .normalize()
    u.uSpin!.value = f.spin
    // The graticule fades in as the body grows on screen (the Earth's at full strength, as in Acts I–V).
    const rPx = R / mpp
    u.uGrid!.value = kind === 'star' ? 0 : (kind === 'earth' ? 1 : 0.55) * smoothstep(30, 110, rPx)
    const pm = camera.projectionMatrix.elements
    u.uP22!.value = pm[10]!
    u.uP32!.value = pm[14]!

    // The quad faces the camera: about the body (its centre moved into the plane through the origin), or the whole screen.
    const m = this.mesh
    m.quaternion.copy(camera.quaternion)
    const aspect = width / height
    const full = 2.2 * view.H * Math.sqrt(1 + aspect * aspect)
    const side = 2.2 * (R + glow)
    if (side < full) {
      const cb = cx * back[0] + cy * back[1] + cz * back[2]
      tmp.set(cx - cb * back[0], cy - cb * back[1], cz - cb * back[2])
      m.position.copy(tmp)
      m.scale.set(side, side, 1)
    } else {
      m.position.set(0, 0, 0)
      m.scale.set(full, full, 1)
    }
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}
