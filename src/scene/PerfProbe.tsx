import { useEffect } from 'react'
import { useFrame, useThree } from '@react-three/fiber'

declare global {
  interface Window {
    /** Dev only: draw calls and triangles of the last full frame (all passes). */
    __deltavPerf?: { calls: number; triangles: number }
  }
}

/** Dev-only: totals renderer stats across every pass of a frame (budget: < 150 calls). */
export function PerfProbe() {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    gl.info.autoReset = false
    return () => {
      gl.info.autoReset = true
    }
  }, [gl])
  useFrame(() => {
    window.__deltavPerf = { calls: gl.info.render.calls, triangles: gl.info.render.triangles }
    gl.info.reset()
  }, -1000)
  return null
}
