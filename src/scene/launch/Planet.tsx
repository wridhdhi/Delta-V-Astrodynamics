import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { R_EARTH } from '@/sim/constants'
import { useFlight } from '@/store/flight'
import { useSettings } from '@/store/settings'
import { text } from '@/styles/tokens'
import { vec3 } from '@/sim/vec3'
import { hexToGlsl } from './rocketParts'
import { sky } from './skyState'
import { gridMinor, localGridStrength, smoothstep, view } from './view'

const scratch = { pad: vec3(), up: vec3(), east: vec3(), north: vec3() }
/** The halo setting, eased so a toggle fades rather than pops. */
const halo = { eased: useSettings.getState().atmosphere ? 1 : 0 }

/** Atmosphere glow: this thick (true km, then exaggerated), at least GLOW_MIN_PX on screen. */
const GLOW_KM = 80
const GLOW_MIN_PX = 14
/** With the atmosphere halo on: a thicker blue shell. */
const ATMO_KM = 120
const ATMO_MIN_PX = 28
/** Graticule: dotted minor lines and solid major lines, deg (plus the equator and prime meridian). */
const GRID_MINOR_DEG = 10
const GRID_MAJOR_DEG = 30

/**
 * The planet as a ray-cast sphere on a screen-filling quad: white clay lit
 * from the upper left of the screen, an Earth-fixed latitude/longitude grid
 * (it turns with the Earth), a hairline limb and a soft atmosphere glow.
 * Writes depth, so orbit lines pass behind it.
 *
 * Orthographic rays o + s·d meet the sphere |x − c| = R where
 *   s² + 2Bs + A = 0,  A = |o|² − 2 o·c + K,  B = d·o − d·c,
 * with K = |c|² − R² and d·c computed in float64 on the CPU. o (the fragment's
 * world position) is small, so A and B stay exact to millimetres at pad zoom
 * even though R is 6 378 km.
 */
export function Planet() {
  const mesh = useRef<THREE.Mesh>(null)
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: true,
        depthTest: true,
        uniforms: {
          uC: { value: new THREE.Vector3() },
          uK: { value: 0 },
          uDC: { value: 0 },
          uD: { value: new THREE.Vector3(0, 0, -1) },
          uR: { value: R_EARTH },
          uMpp: { value: 1 },
          uGlow: { value: 1 },
          uLight: { value: new THREE.Vector3(0, 1, 1) },
          uSpin: { value: 0 },
          uGrid: { value: 0 },
          uP22: { value: -1 },
          uP32: { value: 0 },
          uLocal: { value: 0 },
          uPad: { value: new THREE.Vector3() },
          uEast: { value: new THREE.Vector3(1, 0, 0) },
          uNorth: { value: new THREE.Vector3(0, 0, -1) },
          uMinor: { value: 10 },
          uFocusG: { value: new THREE.Vector3() },
          uHaze: { value: 1e9 },
          uAtmo: { value: 0 },
          uSkyDark: { value: 0 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vO;
          varying float vViewZ;
          void main() {
            vec4 w = modelMatrix * vec4(position, 1.0);
            vO = w.xyz;
            vec4 vp = viewMatrix * w;
            vViewZ = vp.z;
            gl_Position = projectionMatrix * vp;
          }`,
        fragmentShader: /* glsl */ `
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
          // Orthographic depth: ndc z = P[2][2]·z_view + P[3][2] (the fragment stage has no projectionMatrix).
          uniform float uP22;
          uniform float uP32;
          // Local ground grid round the pad (Earth-fixed, metres): strength, pad point and
          // its east/north (world), minor spacing; haze: ground point under the focus, distance.
          uniform float uLocal;
          uniform vec3 uPad;
          uniform vec3 uEast;
          uniform vec3 uNorth;
          uniform float uMinor;
          uniform vec3 uFocusG;
          uniform float uHaze;
          // Atmosphere halo strength (Settings) and how dark the sky behind is.
          uniform float uAtmo;
          uniform float uSkyDark;
          varying vec3 vO;
          varying float vViewZ;
          const vec3 INK = vec3(${hexToGlsl(text.ink)});
          const float PI = 3.14159265;
          const vec3 ATMO = vec3(0.36, 0.58, 0.98);
          const vec3 ATMO_LIMB = vec3(0.55, 0.72, 1.0);

          float gridLine(float x, float spacing) {
            float f = abs(fract(x / spacing + 0.5) - 0.5) * spacing;
            float w = fwidth(x);
            return 1.0 - smoothstep(0.5 * w, 1.5 * w, f);
          }

          // Round dot of radius DOT_R px at multiples of period along a line. across:
          // distance to the line, t: coordinate along it; w*: their screen derivatives.
          const float DOT_R = 1.05;
          float dotAt(float across, float wA, float t, float wT, float period) {
            float f = abs(fract(t / period + 0.5) - 0.5) * period;
            float d = length(vec2(across / max(wA, 1e-9), f / max(wT, 1e-9)));
            return 1.0 - smoothstep(DOT_R - 0.6, DOT_R + 0.6, d);
          }

          // Dotted line at multiples of spacing in x. The dots stay round and DOT_R px at
          // any zoom: their period starts at basePeriod and halves whenever they would be
          // more than 16 px apart, the in-between dots fading in, so they never stretch into dashes.
          float dotted(float x, float wX, float spacing, float t, float wT, float basePeriod) {
            float across = abs(fract(x / spacing + 0.5) - 0.5) * spacing;
            float l = clamp(log2(basePeriod / max(wT, 1e-9) / 8.0), 0.0, 14.0);
            float n = floor(l);
            float p = basePeriod / exp2(n);
            float a = dotAt(across, wX, t, wT, p);
            float b = dotAt(across, wX, t, wT, 0.5 * p);
            return max(a, b * smoothstep(0.15, 0.85, l - n));
          }

          // A grid level fades out as its lines crowd together on screen.
          float clear(float gx, float gy, float spacing) {
            float d = max(fwidth(gx), fwidth(gy)) / spacing;
            return 1.0 - smoothstep(0.06, 0.16, d);
          }

          // Line of a given screen width (px) at multiples of spacing, with the derivative w given.
          float lineW(float x, float spacing, float w, float px) {
            float f = abs(fract(x / spacing + 0.5) - 0.5) * spacing;
            return 1.0 - smoothstep((0.5 * px - 0.5) * w, (0.5 * px + 0.5) * w, f);
          }

          // Earth-fixed graticule on unit vector e (z = spin axis, x = prime meridian):
          //  minor: dotted lines every ${GRID_MINOR_DEG}°, dots evenly spaced along the arc;
          //  major: hairlines every ${GRID_MAJOR_DEG}°;
          //  axes:  the equator and the prime meridian (0° / 180°), heavier.
          float graticule(vec3 e) {
            float lat = degrees(asin(clamp(e.z, -1.0, 1.0)));
            float lon = degrees(atan(e.y, e.x));
            // Same longitude, seam at 0° instead of ±180°: the smaller derivative is the true one.
            float lon2 = degrees(atan(-e.y, -e.x));
            float wLat = fwidth(lat);
            float wLon = min(fwidth(lon), fwidth(lon2));
            float cl = cos(radians(lat));
            // Meridians crowd at the poles: fade them out there.
            float polar = smoothstep(86.0, 78.0, abs(lat));
            // Arc length along a parallel, in degrees of a great circle.
            float along = lon * cl;
            float wAlong = wLon * cl;

            float mn = ${GRID_MINOR_DEG.toFixed(1)};
            float dotP = mn * 0.25;
            // Minor levels drop out when their lines would be closer than ~8 px.
            float minorClear = 1.0 - smoothstep(0.08, 0.14, max(wLat, wAlong) / mn);
            float minor = max(dotted(lat, wLat, mn, along, wAlong, dotP), dotted(lon, wLon, mn, lat, wLat, dotP) * polar) * minorClear;

            float mj = ${GRID_MAJOR_DEG.toFixed(1)};
            float major = max(lineW(lat, mj, wLat, 1.3), lineW(lon, mj, wLon, 1.3) * polar);

            // The equator and the 0° / 180° meridian: the axes the labels count from.
            float axes = max(lineW(lat, 360.0, wLat, 2.0), lineW(lon, 180.0, wLon, 2.0) * smoothstep(89.0, 84.0, abs(lat)));
            return max(max(0.5 * minor, 0.4 * major), 0.66 * axes);
          }

          void main() {
            vec3 o = vO;
            float A = dot(o, o) - 2.0 * dot(o, uC) + uK;
            float B = dot(uD, o) - uDC;
            float disc = B * B - A;
            // Closest approach of the ray above the surface (negative inside the disc).
            float hmin = -disc / (sqrt(max(uR * uR - disc, 0.0)) + uR);
            if (hmin > uGlow) discard;
            float aa = uMpp;
            float inDisc = 1.0 - smoothstep(-0.5 * aa, 0.5 * aa, hmin);

            vec3 col = vec3(1.0);
            float depth = 1.0;
            float hazeA = 0.0;
            if (disc >= 0.0) {
              float s = -B - sqrt(disc);
              vec3 n = normalize(o + s * uD - uC);
              float lit = clamp(dot(n, uLight), 0.0, 1.0);
              col = mix(vec3(0.788, 0.804, 0.831), vec3(1.0), smoothstep(0.1, 0.9, lit));
              // Earth-fixed grid: undo the spin about z.
              float c = cos(uSpin), sn = sin(uSpin);
              vec3 e = vec3(c * n.x + sn * n.y, -sn * n.x + c * n.y, n.z);
              if (uGrid > 0.0) col = mix(col, INK, uGrid * graticule(e));
              if (uLocal > 0.0) {
                // Hit point relative to the focus (small numbers, exact at pad zoom).
                vec3 hp = o + s * uD;
                vec3 q = hp - uPad;
                float gx = dot(q, uEast), gy = dot(q, uNorth);
                float mn = uMinor, mj = uMinor * 10.0, sp = uMinor * 100.0;
                float wx = fwidth(gx), wy = fwidth(gy);
                float lMin = max(dotted(gx, wx, mn, gy, wy, 0.25 * mn), dotted(gy, wy, mn, gx, wx, 0.25 * mn)) * clear(gx, gy, mn);
                float lMaj = max(gridLine(gx, mj), gridLine(gy, mj)) * clear(gx, gy, mj);
                float lSup = max(gridLine(gx, sp), gridLine(gy, sp)) * clear(gx, gy, sp);
                float lg = max(max(0.3 * lMin, 0.1 * lMaj), 0.17 * lSup);
                // The ground near the pad is a shade darker than the clay planet, so it reads as ground.
                col = mix(col, col * 0.965, uLocal);
                col = mix(col, INK, uLocal * lg);
                // Aerial haze: ground far from the focus fades into the sky.
                hazeA = uLocal * smoothstep(uHaze, 2.5 * uHaze, length(hp - uFocusG));
              }
              // Atmosphere seen edge-on: the disc turns blue toward the limb on the day side.
              float facing = clamp(dot(n, -uD), 0.0, 1.0);
              col = mix(col, ATMO_LIMB * (0.55 + 0.45 * lit), uAtmo * 0.6 * pow(1.0 - facing, 3.0));
              // Limb hairline (only without the halo, which draws the edge itself).
              col = mix(col, INK, 0.1 * (1.0 - uAtmo) * (1.0 - smoothstep(0.0, aa, abs(hmin + 0.5 * aa))));
              float vz = vViewZ - s;
              float ndc = uP22 * vz + uP32;
              depth = clamp(ndc * 0.5 + 0.5, 0.0, 1.0);
            }
            // Glow above the limb: a pale rim, or with the halo on a blue shell thinning outward.
            float plain = 1.0 - smoothstep(uGlow * 0.3, uGlow, hmin);
            float shell = exp(-3.2 * hmin / uGlow) * (1.0 - smoothstep(0.7 * uGlow, uGlow, hmin));
            float glow = hmin > 0.0 ? mix(0.75 * plain * (1.0 - 0.6 * uSkyDark), 0.95 * shell, uAtmo) : 0.0;
            if (disc < 0.0) col = mix(vec3(1.0), ATMO, uAtmo);
            gl_FragDepth = depth;
            gl_FragColor = vec4(col, (inDisc + (1.0 - inDisc) * glow) * (1.0 - hazeA));
          }`,
      }),
    [],
  )

  useFrame((state) => {
    const m = mesh.current
    const sess = useFlight.getState().session
    if (!m || !sess || !view.ready) return
    const [ax, ay, az] = view.anchor
    const aLen = Math.hypot(ax, ay, az)
    const u = material.uniforms
    // Planet centre in world coordinates, and the view direction d = −back.
    const dx = -view.back[0], dy = -view.back[1], dz = -view.back[2]
    u.uC!.value.set(-ax, -ay, -az)
    u.uK!.value = (aLen - R_EARTH) * (aLen + R_EARTH)
    u.uDC!.value = -(dx * ax + dy * ay + dz * az)
    u.uD!.value.set(dx, dy, dz)
    u.uMpp!.value = view.mPerPx
    // Halo: eased toward the setting so a toggle fades rather than pops.
    // Close in, the camera is inside the air: the sky colour does that job, so the shell fades in with zoom.
    const atmo = useSettings.getState().atmosphere ? 1 : 0
    halo.eased += (atmo - halo.eased) * 0.15
    const a = halo.eased * smoothstep(0.3, 1.1, view.z)
    u.uAtmo!.value = a
    u.uSkyDark!.value = sky.dark
    u.uGlow!.value = Math.max((GLOW_KM + a * (ATMO_KM - GLOW_KM)) * 1000 * view.k, (GLOW_MIN_PX + a * (ATMO_MIN_PX - GLOW_MIN_PX)) * view.mPerPx)
    const { right, up, back } = view
    u.uLight!.value
      .set(
        -0.3 * right[0] + 0.75 * up[0] + 0.6 * back[0],
        -0.3 * right[1] + 0.75 * up[1] + 0.6 * back[1],
        -0.3 * right[2] + 0.75 * up[2] + 0.6 * back[2],
      )
      .normalize()
    u.uSpin!.value = (sess.sim.env.rotationRate * sess.sim.state.t) % (2 * Math.PI)
    // The grid fades in once the view is wide enough to show its lines apart.
    u.uGrid!.value = smoothstep(0.35, 1.0, view.z)
    const pm = state.camera.projectionMatrix.elements
    u.uP22!.value = pm[10]!
    u.uP32!.value = pm[14]!

    // Ground grid round the pad, Earth-fixed (the ground is not exaggerated: altitude 0).
    const local = localGridStrength(view.z)
    u.uLocal!.value = local
    if (local > 0) {
      const t = scratch
      sess.padPosition(t.pad)
      sess.sim.localFrame(t.pad, t.up, t.east, t.north)
      u.uPad!.value.set(t.pad[0] - ax, t.pad[1] - ay, t.pad[2] - az)
      u.uEast!.value.set(t.east[0], t.east[1], t.east[2])
      u.uNorth!.value.set(t.north[0], t.north[1], t.north[2])
      u.uMinor!.value = gridMinor(view.mPerPx)
      const f = aLen > 0 ? R_EARTH / aLen - 1 : 0
      u.uFocusG!.value.set(ax * f, ay * f, az * f)
      u.uHaze!.value = 1.6 * view.H
    }

    // A screen-filling quad facing the camera, halfway down the depth range.
    const aspect = state.size.width / state.size.height
    const side = 2.2 * view.H * Math.sqrt(1 + aspect * aspect)
    m.scale.set(side, side, 1)
    m.quaternion.copy(state.camera.quaternion)
    m.position.set(0, 0, 0)
  }, 0)

  return (
    <mesh ref={mesh} material={material} frustumCulled={false} renderOrder={-1}>
      <planeGeometry args={[1, 1]} />
    </mesh>
  )
}
