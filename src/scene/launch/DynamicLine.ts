import * as THREE from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'

export interface DynamicLineOptions {
  color: string
  /** Screen pixels. */
  width: number
  opacity?: number
  /** Dash and gap in screen pixels; omit for a solid line. */
  dash?: [number, number]
}

/**
 * A fat polyline whose points are rewritten every frame without allocating:
 * the floating origin moves each frame, so world positions change even
 * when the path does not.
 */
export class DynamicLine {
  readonly line: Line2
  readonly material: LineMaterial
  readonly capacity: number
  private readonly geometry: LineGeometry
  private readonly seg: Float32Array
  private readonly segBuf: THREE.InstancedInterleavedBuffer
  private readonly dist: Float32Array | null = null
  private readonly distBuf: THREE.InstancedInterleavedBuffer | null = null
  private readonly dash: [number, number] | null

  constructor(capacity: number, opts: DynamicLineOptions) {
    this.capacity = capacity
    this.geometry = new LineGeometry()
    this.geometry.setPositions(new Float32Array(capacity * 3))
    const start = this.geometry.attributes.instanceStart as THREE.InterleavedBufferAttribute
    this.segBuf = start.data as THREE.InstancedInterleavedBuffer
    this.segBuf.setUsage(THREE.DynamicDrawUsage)
    this.seg = this.segBuf.array as Float32Array

    this.dash = opts.dash ?? null
    if (this.dash) {
      this.dist = new Float32Array((capacity - 1) * 2)
      this.distBuf = new THREE.InstancedInterleavedBuffer(this.dist, 2, 1)
      this.distBuf.setUsage(THREE.DynamicDrawUsage)
      this.geometry.setAttribute('instanceDistanceStart', new THREE.InterleavedBufferAttribute(this.distBuf, 1, 0))
      this.geometry.setAttribute('instanceDistanceEnd', new THREE.InterleavedBufferAttribute(this.distBuf, 1, 1))
    }

    const opacity = opts.opacity ?? 1
    this.material = new LineMaterial({
      color: new THREE.Color(opts.color).getHex(),
      linewidth: opts.width,
      worldUnits: false,
      transparent: true,
      opacity,
      depthWrite: false,
      dashed: Boolean(this.dash),
    })
    this.line = new Line2(this.geometry, this.material)
    this.line.frustumCulled = false
    this.geometry.instanceCount = 0
  }

  /**
   * Set the points (x, y, z triples, world frame) and the frame's scale.
   * @param mPerPx world metres per screen pixel (dash lengths are in pixels)
   */
  set(points: ArrayLike<number>, count: number, mPerPx: number, widthPx: number, heightPx: number) {
    const n = Math.min(count, this.capacity)
    const segs = Math.max(0, n - 1)
    let d = 0
    for (let i = 0; i < segs; i++) {
      const x0 = points[3 * i]!, y0 = points[3 * i + 1]!, z0 = points[3 * i + 2]!
      const x1 = points[3 * i + 3]!, y1 = points[3 * i + 4]!, z1 = points[3 * i + 5]!
      const o = 6 * i
      this.seg[o] = x0
      this.seg[o + 1] = y0
      this.seg[o + 2] = z0
      this.seg[o + 3] = x1
      this.seg[o + 4] = y1
      this.seg[o + 5] = z1
      if (this.dist) {
        this.dist[2 * i] = d
        d += Math.hypot(x1 - x0, y1 - y0, z1 - z0)
        this.dist[2 * i + 1] = d
      }
    }
    this.segBuf.needsUpdate = true
    if (this.distBuf) this.distBuf.needsUpdate = true
    this.geometry.instanceCount = segs
    this.line.visible = segs > 0

    this.material.resolution.set(widthPx, heightPx)
    if (this.dash) {
      this.material.dashSize = this.dash[0] * mPerPx
      this.material.gapSize = this.dash[1] * mPerPx
    }
  }

  hide() {
    this.line.visible = false
  }

  dispose() {
    this.geometry.dispose()
    this.material.dispose()
  }
}
