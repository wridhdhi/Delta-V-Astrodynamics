import { useRef } from 'react'
import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { cn } from '@/lib/utils'

interface CalloutProps {
  /** Height on the rocket axis (local to the parent group). */
  y: number
  /** Distance from the axis to the dot, toward the screen side. */
  radius: number
  side: 'left' | 'right'
  title: string
  sub: string
}

const right = new THREE.Vector3()

/**
 * Leader-line label (mockup callouts). The dot sits on the part's edge
 * facing the given screen side, whatever the camera angle.
 */
export function Callout({ y, radius, side, title, sub }: CalloutProps) {
  const ref = useRef<THREE.Group>(null)
  useFrame(({ camera }) => {
    if (!ref.current) return
    right.setFromMatrixColumn(camera.matrixWorld, 0)
    right.y = 0
    right.normalize().multiplyScalar(side === 'right' ? radius : -radius)
    ref.current.position.set(right.x, y, right.z)
  })
  return (
    <group ref={ref}>
      <Html zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
        <div
          className={cn(
            'flex -translate-y-1/2 select-none items-center whitespace-nowrap font-sans',
            side === 'left' && '-translate-x-full flex-row-reverse',
          )}
        >
          <span className="size-[5px] shrink-0 rounded-full bg-ink" />
          <span className="h-px w-[110px] bg-ink/35" />
          <span className={cn('flex flex-col gap-0.5 px-1.5', side === 'left' && 'items-end')}>
            <span className="text-xs font-semibold text-ink">{title}</span>
            <span className="text-xs text-muted">{sub}</span>
          </span>
        </div>
      </Html>
    </group>
  )
}
