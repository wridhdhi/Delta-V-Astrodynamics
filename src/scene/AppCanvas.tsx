import { Canvas } from '@react-three/fiber'
import type { View } from '@/input/keymap'
import { DesignScene, TURNTABLE_H } from './DesignScene'
import { LaunchScene } from './launch/LaunchScene'
import { PerfProbe } from './PerfProbe'
import { Studio } from './Studio'

/** Full-viewport base layer. One WebGL context shared by both views. */
export function AppCanvas({ view }: { view: View }) {
  return (
    <Canvas
      className="!absolute inset-0"
      style={{ width: '100vw', height: '100vh' }}
      dpr={[1, 2]}
      // Stencil: the Launch view's planar shadows darken each ground pixel once.
      gl={{ antialias: true, powerPreference: 'high-performance', stencil: true }}
      camera={{ position: [0, 3.6, 13.8], fov: 35, near: 0.05, far: 200 }}
    >
      {import.meta.env.DEV && <PerfProbe />}
      {view === 'design' ? (
        <>
          <Studio shadowY={-TURNTABLE_H} />
          <DesignScene />
        </>
      ) : (
        <LaunchScene />
      )}
    </Canvas>
  )
}
