import { useEffect, useRef, useState, type ElementRef } from 'react'
import { OrbitControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { BOOSTERS, ENGINES, PAYLOADS, SLOTS } from '@/sim/parts'
import { useDesign, useFlownConfig, type DesignPart } from '@/store/design'
import { clayMaterial, ringMaterial } from './materials'
import { LanderModel } from './LanderModel'
import type { VehicleConfig } from '@/sim/vehicle'
import { Rocket, type CalloutText } from './Rocket'
import { geo } from './rocketGeometry'

/** Turntable height; its top face is y = 0, so the rocket stands at the origin. */
export const TURNTABLE_H = 0.14
const TURNTABLE_R = 1.6

/** Camera framing matched to the mockup: rocket from y ≈ 100 px to the table at ≈ 590 px. */
const HOME = { target: new THREE.Vector3(0, 1.45, 0), position: new THREE.Vector3(0, 3.3, 13.8) }
const ZOOM_STEP = 0.8

export function DesignScene() {
  // What the current level flies: its hardware on top, Stage 2 at the load the ascent left.
  const config = useFlownConfig()
  const mode = useDesign((s) => s.viewMode)
  const selected = useDesign((s) => s.selected)
  const select = useDesign((s) => s.select)

  const pct = (f: number) => `fuel ${Math.round(f * 100)}%`
  const callouts: Partial<Record<DesignPart | 'planes', CalloutText>> = config.payloadId === 'capsule'
    ? {
        payload: { title: 'Wren capsule · in orbit', sub: '3.5 t · 3.9 m shield · shown 3× size' },
        ...(config.retro && {
          kick: {
            title: `Retro pack${selected === 'kick' ? ' · selected' : ''}`,
            sub: `${SLOTS.retro.motors} solids · ${Math.round(config.retro.fuelFraction * SLOTS.retro.capacity)} kg`,
          },
        }),
      }
    : config.payloadId === 'probe'
    ? {
        payload: { title: config.departure?.engineId === 'fusion' ? 'Pathfinder probe · at another star' : 'Pathfinder probe · in parking orbit', sub: '1.5 t dry · shown 3× size' },
        kick: config.departure
          ? { title: config.departure.engineId === 'fusion' ? 'Fusion stage · fiction' : 'Departure stage', sub: `${ENGINES[config.departure.engineId].name} · ${Math.round(config.departure.fuelFraction * SLOTS.departure.capacity).toLocaleString('en-US')} kg` }
          : { title: 'Ion engine', sub: `${ENGINES.ion.thrustVac} N · ${SLOTS.ion.capacity} kg xenon` },
      }
    : config.sat
    ? {
        payload: config.rcs ? { title: 'Relay-1 · chaser', sub: 'LEO · RCS quads · shown 3× size' } : { title: 'Relay-1 · on station', sub: 'GEO · shown 3× size' },
        // The thruster quad sits under the satellite (it borrows the kick slot's callout).
        kick: {
          title: `Thrusters ×${SLOTS.sat.thrusters}`,
          sub: `${ENGINES.hydrazine.thrustVac} N hydrazine · ${Math.round(config.sat.fuelFraction * SLOTS.sat.capacity)} kg`,
        },
      }
    : {
        payload: payloadCallout(config),
        ...(config.tug && {
          kick: {
            title: `Tug${selected === 'kick' ? ' · selected' : ''}`,
            sub: `Biprop · ${Math.round(config.tug.fuelFraction * SLOTS.tug.capacity).toLocaleString('en-US')} kg`,
          },
        }),
        ...(config.kick && {
          kick: {
            title: `Kick motor${selected === 'kick' ? ' · selected' : ''}`,
            sub: `Solid · ${Math.round(config.kick.fuelFraction * SLOTS.kick.capacity).toLocaleString('en-US')} kg`,
          },
        }),
        s2: { title: `Stage 2${selected === 's2' ? ' · selected' : ''}`, sub: `${ENGINES[config.s2.engineId].name} · ${pct(config.s2.fuelFraction)}` },
        s1: { title: `Stage 1${selected === 's1' ? ' · selected' : ''}`, sub: `${ENGINES[config.s1.engineId].name} ×9 · ${pct(config.s1.fuelFraction)}` },
        boosters: boosterCallout(config),
        planes: { title: 'Separation planes', sub: 'B · Space · J' },
      }

  return (
    <group>
      <CameraRig />
      <mesh
        material={clayMaterial}
        position={[0, -TURNTABLE_H / 2, 0]}
        geometry={geo('turntable', () => new THREE.CylinderGeometry(TURNTABLE_R, TURNTABLE_R, TURNTABLE_H, 96))}
        onClick={(e) => e.delta < 4 && e.stopPropagation()}
      />
      <mesh
        material={ringMaterial}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.002, 0]}
        geometry={geo('turntable-ring', () => new THREE.RingGeometry(1.31, 1.325, 96))}
      />
      {config.lander ? <LanderModel config={config} mode={mode} /> : <Rocket config={config} mode={mode} selected={selected} onSelect={select} callouts={callouts} />}
    </group>
  )
}

/** The payload's callout: Relay-1 as before; builder payloads by name, mass and stowed size. */
function payloadCallout(config: VehicleConfig): CalloutText {
  if (config.dispenser) {
    const n = config.dispenser.count
    const t = (n * PAYLOADS.smallsat.mass + SLOTS.dispenser.frameDry) / 1000
    return { title: `Dispenser · ${n} × Smallsat`, sub: `${t.toFixed(2)} t · in fairing` }
  }
  const p = PAYLOADS[config.payloadId ?? 'relay1']
  if (!p.diameter || !p.length) return { title: 'Relay-1 satellite', sub: '1.8 t · in fairing' }
  const mass = p.mass >= 1000 ? `${(p.mass / 1000).toFixed(1)} t` : `${p.mass} kg`
  return { title: p.name, sub: `${mass} · ${p.diameter.toFixed(1)} × ${p.length.toFixed(1)} m · in fairing` }
}

/** The boosters' callout: the kind and count, and whether they throttle. */
function boosterCallout(config: VehicleConfig): CalloutText {
  if ((config.heavyBoosters ?? 0) > 0) return { title: `Heavy boosters ×${config.heavyBoosters}`, sub: 'fixed fuel' }
  const kind = config.boosterKind ?? 'standard'
  if (kind === 'standard') return { title: `Solid boosters ×${config.boosterCount}`, sub: 'fixed fuel' }
  const b = BOOSTERS[kind]
  return { title: `${b.name} ×${config.boosterCount}`, sub: b.throttle ? 'throttle with the core' : 'fixed fuel' }
}

function CameraRig() {
  const controls = useRef<ElementRef<typeof OrbitControls>>(null)
  const camera = useThree((s) => s.camera)
  const command = useDesign((s) => s.camera)
  const [autoRotate, setAutoRotate] = useState(true)

  // Frame the rocket when the view opens.
  useEffect(() => {
    camera.position.copy(HOME.position)
    controls.current?.target.copy(HOME.target)
    controls.current?.update()
  }, [camera])

  useEffect(() => {
    const c = controls.current
    if (!c || command.n === 0) return
    if (command.kind === 'reset') {
      camera.position.copy(HOME.position)
      c.target.copy(HOME.target)
    } else {
      const offset = camera.position.clone().sub(c.target)
      const len = THREE.MathUtils.clamp(
        offset.length() * (command.kind === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP),
        c.minDistance,
        c.maxDistance,
      )
      camera.position.copy(c.target).add(offset.setLength(len))
    }
    c.update()
  }, [command, camera])

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enablePan={false}
      enableDamping
      dampingFactor={0.08}
      minDistance={6}
      maxDistance={28}
      minPolarAngle={0.25}
      maxPolarAngle={Math.PI / 2 - 0.03}
      autoRotate={autoRotate}
      autoRotateSpeed={0.35}
      onStart={() => setAutoRotate(false)}
    />
  )
}
