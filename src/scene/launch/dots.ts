/**
 * Small particles for the Flow smoke: camera-facing instanced quads drawn
 * as soft dots, each stretched into a short streak along its motion on
 * screen. No texture. One draw call. The caller writes positions, radii, colours and opacities
 * straight into the arrays and calls commit(n).
 */
import * as THREE from 'three'

const VERTEX = /* glsl */ `
  attribute float aAlpha;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 c = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
    float r = instanceMatrix[0].x;
    // A streak: stretched along its screen direction (unit), by its stretch (≥ 1).
    vec2 dir = instanceMatrix[0].yz;
    float stretch = max(1.0, instanceMatrix[1].x);
    vec2 perp = vec2(-dir.y, dir.x);
    c.xy += (dir * position.x * stretch + perp * position.y) * r;
    gl_Position = projectionMatrix * c;
    vUv = position.xy;
    vAlpha = aAlpha;
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(1.0);
    #endif
  }`

const FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    float d = length(vUv);
    float a = (1.0 - smoothstep(0.3, 1.0, d)) * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }`

export interface DotMesh {
  mesh: THREE.InstancedMesh
  /** 16 floats per dot: [0] radius, [1..2] streak direction on screen (unit), [4] stretch, [12..14] position. */
  matrices: Float32Array
  colors: Float32Array
  alphas: Float32Array
  commit: (n: number) => void
  dispose: () => void
}

export function createDotMesh(capacity: number, renderOrder = 4): DotMesh {
  const geometry = new THREE.PlaneGeometry(2, 2)
  const alphas = new Float32Array(capacity)
  const alpha = new THREE.InstancedBufferAttribute(alphas, 1)
  alpha.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('aAlpha', alpha)
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  })
  const mesh = new THREE.InstancedMesh(geometry, material, capacity)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const colors = new Float32Array(capacity * 3)
  mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3)
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.renderOrder = renderOrder
  const matrices = mesh.instanceMatrix.array as Float32Array
  return {
    mesh,
    matrices,
    colors,
    alphas,
    commit: (n) => {
      mesh.count = n
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, n * 16)
      mesh.instanceMatrix.needsUpdate = true
      const ic = mesh.instanceColor!
      ic.clearUpdateRanges()
      ic.addUpdateRange(0, n * 3)
      ic.needsUpdate = true
      alpha.clearUpdateRanges()
      alpha.addUpdateRange(0, n)
      alpha.needsUpdate = true
    },
    dispose: () => {
      geometry.dispose()
      material.dispose()
    },
  }
}
