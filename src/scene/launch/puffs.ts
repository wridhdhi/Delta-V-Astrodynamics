/**
 * Soft particle billboards for exhaust smoke and explosions: camera-facing
 * instanced quads that sample a procedural cloud atlas (2×2 cells of fBm
 * noise inside a ragged round edge) and shade it as a lit volume (a sphere
 * normal bent by the noise gradient). One draw call per mesh.
 *
 * Per instance: position and size (instanceMatrix: translation, uniform
 * scale), colour (instanceColor), opacity (aAlpha) and a spin (aSpin, rad)
 * that turns the texture so neighbouring puffs never look alike.
 */
import * as THREE from 'three'

const CELL = 128
const SIZE = 2 * CELL

let atlas: THREE.DataTexture | null = null

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y)
  const fx = x - xi, fy = y - yi
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy)
  const a = hash(xi, yi, seed), b = hash(xi + 1, yi, seed)
  const c = hash(xi, yi + 1, seed), d = hash(xi + 1, yi + 1, seed)
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
}

function fbm(x: number, y: number, seed: number): number {
  let v = 0, amp = 0.5, f = 1
  for (let o = 0; o < 5; o++) {
    v += amp * valueNoise(x * f, y * f, seed + o * 17)
    f *= 2.03
    amp *= 0.5
  }
  return v
}

/** Billow noise (sum of |2n − 1|): rounded lumps with creases between, like cauliflower smoke. */
function billow(x: number, y: number, seed: number): number {
  let v = 0, amp = 0.5, f = 1
  for (let o = 0; o < 6; o++) {
    v += amp * (1 - Math.abs(2 * valueNoise(x * f, y * f, seed + o * 31) - 1))
    f *= 2.1
    amp *= 0.52
  }
  return v
}

/** The cloud atlas: R = density, G = detail, B/A = noise gradient (packed 0..1). */
export function puffAtlas(): THREE.DataTexture {
  if (atlas) return atlas
  const data = new Uint8Array(SIZE * SIZE * 4)
  const noise = new Float32Array(CELL * CELL)
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * CELL, oy = Math.floor(cell / 2) * CELL
    for (let j = 0; j < CELL; j++) {
      for (let i = 0; i < CELL; i++) {
        const x = (i / CELL) * 4, y = (j / CELL) * 4
        noise[j * CELL + i] = 0.45 * fbm(x, y, 11 + cell * 101) + 0.55 * billow(x * 1.3, y * 1.3, 7 + cell * 59)
      }
    }
    for (let j = 0; j < CELL; j++) {
      for (let i = 0; i < CELL; i++) {
        const n = noise[j * CELL + i]!
        const u = (i + 0.5) / CELL * 2 - 1, v = (j + 0.5) / CELL * 2 - 1
        const r = Math.hypot(u, v)
        // Ragged edge: the noise eats into the disc; the cell border stays empty.
        const edge = r + 0.55 * (n - 0.5)
        const t = Math.min(1, Math.max(0, (0.98 - edge) / 0.5))
        const density = t * t * (3 - 2 * t) * Math.max(0, 1 - Math.pow(r, 6))
        const nx = noise[j * CELL + Math.min(CELL - 1, i + 1)]! - noise[j * CELL + Math.max(0, i - 1)]!
        const ny = noise[Math.min(CELL - 1, j + 1) * CELL + i]! - noise[Math.max(0, j - 1) * CELL + i]!
        const k = 4 * ((oy + j) * SIZE + ox + i)
        data[k] = Math.round(255 * density)
        data[k + 1] = Math.round(255 * Math.min(1, Math.max(0, n)))
        data[k + 2] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + nx * 6)))
        data[k + 3] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + ny * 6)))
      }
    }
  }
  atlas = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat)
  atlas.magFilter = THREE.LinearFilter
  atlas.minFilter = THREE.LinearMipmapLinearFilter
  atlas.generateMipmaps = true
  atlas.needsUpdate = true
  return atlas
}

const VERTEX = /* glsl */ `
  attribute float aAlpha;
  attribute float aSpin;
  uniform vec3 uLight;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vColor;
  varying vec2 vCell;
  varying vec2 vLight;
  void main() {
    vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float sc = length(instanceMatrix[0].xyz);
    float cs = cos(aSpin), sn = sin(aSpin);
    vec2 p = position.xy;
    c.xy += vec2(cs * p.x - sn * p.y, sn * p.x + cs * p.y) * sc;
    gl_Position = projectionMatrix * c;
    vUv = uv;
    vAlpha = aAlpha;
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(1.0);
    #endif
    float id = mod(float(gl_InstanceID), 4.0);
    vCell = vec2(mod(id, 2.0), floor(id / 2.0));
    // The light, turned into the quad's own (spun) frame.
    vLight = vec2(cs * uLight.x + sn * uLight.y, -sn * uLight.x + cs * uLight.y);
  }`

const FRAGMENT = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec3 uLight;
  uniform vec3 uShade;
  uniform float uEmissive;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vColor;
  varying vec2 vCell;
  varying vec2 vLight;
  void main() {
    vec4 t = texture2D(uAtlas, (vCell + vUv) * 0.5);
    float a = t.r * vAlpha;
    if (a < 0.003) discard;
    vec3 col;
    if (uEmissive > 0.5) {
      // Fire: a hot core inside a flickering skin.
      float core = smoothstep(0.35, 1.0, t.r) * (0.6 + 0.8 * t.g);
      col = mix(vColor * (0.7 + 0.5 * t.g), vec3(1.0, 0.97, 0.88), core * 0.55);
    } else {
      // Smoke as a dense lit volume: a sphere normal bent by the billow lumps,
      // wrap lighting, self-shadow where the puff is thick on the side away from
      // the light, and a thin bright rim where it thins out toward the light.
      vec2 p = vUv * 2.0 - 1.0;
      float z = sqrt(max(0.0, 1.0 - dot(p, p)));
      vec3 n = normalize(vec3(p * 0.8 + (t.ba - 0.5) * 2.8, z + 0.3));
      vec3 L = normalize(vec3(vLight, uLight.z));
      float l = clamp((dot(n, L) + 0.35) / 1.35, 0.0, 1.0);
      float thick = smoothstep(0.2, 0.95, t.r);
      float self = 1.0 - 0.45 * thick * (1.0 - l);
      float shade = (0.22 + 0.78 * l * l) * self;
      col = mix(vColor * uShade, vColor, shade);
      // Grain: the lumps' creases a touch darker, so the cloud reads as particles.
      col *= 0.8 + 0.32 * t.g;
      float rim = (1.0 - thick) * smoothstep(0.1, 0.8, dot(normalize(p + 1e-4), vLight));
      col += 0.07 * rim;
      // Thick parts are opaque: denser, crisper billows.
      a = smoothstep(0.02, 0.55, t.r) * vAlpha;
    }
    gl_FragColor = vec4(col, a);
  }`

/** Light direction in view space (up-left, toward the viewer), as the scene lights. */
const VIEW_LIGHT = new THREE.Vector3(-0.35, 0.8, 0.5).normalize()

export interface PuffMesh {
  mesh: THREE.InstancedMesh
  alpha: THREE.InstancedBufferAttribute
  spin: THREE.InstancedBufferAttribute
  dispose: () => void
}

/**
 * An instanced billboard mesh. `emissive` = fire (unlit, not tone mapped);
 * otherwise lit smoke whose shadowed side is `shade` × its colour.
 */
export function createPuffMesh(capacity: number, opts: { emissive?: boolean; shade?: number; renderOrder?: number } = {}): PuffMesh {
  const geometry = new THREE.PlaneGeometry(2, 2)
  const alpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1)
  alpha.setUsage(THREE.DynamicDrawUsage)
  const spin = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1)
  spin.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('aAlpha', alpha)
  geometry.setAttribute('aSpin', spin)
  const shade = opts.shade ?? 0.62
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uAtlas: { value: puffAtlas() },
      uLight: { value: VIEW_LIGHT },
      uShade: { value: new THREE.Vector3(shade, shade * 1.02, shade * 1.08) },
      uEmissive: { value: opts.emissive ? 1 : 0 },
    },
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  })
  const mesh = new THREE.InstancedMesh(geometry, material, capacity)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.renderOrder = opts.renderOrder ?? 4
  return {
    mesh,
    alpha,
    spin,
    dispose: () => {
      geometry.dispose()
      material.dispose()
    },
  }
}

const m4 = new THREE.Matrix4()
const qId = new THREE.Quaternion()
const pos = new THREE.Vector3()
const scl = new THREE.Vector3()

/** Write one billboard: world position, radius, colour, opacity, spin. */
export function setPuff(p: PuffMesh, i: number, x: number, y: number, z: number, radius: number, color: THREE.Color, alpha: number, spin: number) {
  pos.set(x, y, z)
  scl.setScalar(radius)
  m4.compose(pos, qId, scl)
  p.mesh.setMatrixAt(i, m4)
  p.mesh.setColorAt(i, color)
  p.alpha.array[i] = alpha
  p.spin.array[i] = spin
}

/** Finish a frame: draw the first n. */
export function commitPuffs(p: PuffMesh, n: number) {
  p.mesh.count = n
  p.mesh.instanceMatrix.needsUpdate = true
  if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true
  p.alpha.needsUpdate = true
  p.spin.needsUpdate = true
}
