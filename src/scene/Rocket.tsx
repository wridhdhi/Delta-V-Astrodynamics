import { useRef, useState, type ReactNode } from 'react'
import { Edges, useCursor } from '@react-three/drei'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import type { DesignPart, ViewMode } from '@/store/design'
import type { VehicleConfig } from '@/sim/vehicle'
import { accent, text } from '@/styles/tokens'
import { Callout } from './Callout'
import {
  clayMaterial,
  fuelMaterials,
  hardwareMaterial,
  panelMaterial,
  shellMaterial,
} from './materials'
import { bellGeometry, DIM, geo, noseGeometry } from './rocketGeometry'
import { boosterAngles, CAPSULE_H, CAPSULE_R, capsuleGeometry, kickMotorGeometry, retroPackGeometry, satLift } from './launch/rocketParts'
import { boosterCountOf, boosterGeoms, boosterShape, boosterVariantOf, payloadGeoms, payloadModelOf, TUG_R, tugGeometry, type BoosterVariant } from './partModels'
import { PayloadModel } from './PayloadModel'

export interface CalloutText {
  title: string
  sub: string
}

interface RocketProps {
  config: VehicleConfig
  mode: ViewMode
  selected: DesignPart
  onSelect: (p: DesignPart) => void
  callouts?: Partial<Record<DesignPart | 'planes', CalloutText>>
}

/** Exploded-view offsets (scene units). */
const EXPLODE = { inter: 0.18, s2: 0.42, kick: 0.58, payload: 0.8, nose: 1.2, booster: 0.5 }

/** The satellite shown on its own: its base this high over the table, at this scale (display only). */
const SAT_ALONE = { baseY: 0.95, scale: 3 }

const S1_ENGINES: [number, number][] = [
  [0, 0],
  ...Array.from({ length: 8 }, (_, i): [number, number] => {
    const a = (i / 8) * Math.PI * 2
    return [Math.cos(a) * 0.25, Math.sin(a) * 0.25]
  }),
]

export function Rocket({ config, mode, selected, onSelect, callouts = {} }: RocketProps) {
  const [hovered, setHovered] = useState<DesignPart | null>(null)
  useCursor(hovered !== null)

  const shell = mode === 'solid' ? clayMaterial : shellMaterial
  const showFuel = mode !== 'solid'
  const exploded = mode === 'exploded'

  const inter = useRef<THREE.Group>(null)
  const s2 = useRef<THREE.Group>(null)
  const payload = useRef<THREE.Group>(null)
  const kick = useRef<THREE.Group>(null)
  const kickFitted = Boolean(config.kick || config.tug)
  const lift = satLift(kickFitted)
  const nose = useRef<THREE.Group>(null)
  const boosters = useRef<THREE.Group>(null)
  // Builder kinds and the Act X heavy strap-ons: each drawn to its own size.
  const bVariant = boosterVariantOf(config)
  const bCount = boosterCountOf(config)
  const bShape = boosterShape(bVariant)
  const angles = boosterAngles(bCount)
  // Builder payloads (cubesats, comsat, rover, telescope, dispenser) to scale on the seat.
  const plModel = payloadModelOf(config)
  const pl = plModel ? payloadGeoms(plModel, DIM.sat.y0, config.dispenser?.count) : null

  useFrame((_, dt) => {
    const k = 1 - Math.exp(-dt * 8)
    const ease = (g: THREE.Group | null, target: number) => {
      if (g) g.position.y += (target - g.position.y) * k
    }
    ease(inter.current, exploded ? EXPLODE.inter : 0)
    ease(s2.current, exploded ? EXPLODE.s2 : 0)
    ease(payload.current, exploded ? EXPLODE.payload : 0)
    ease(kick.current, exploded ? EXPLODE.kick : 0)
    ease(nose.current, exploded ? EXPLODE.nose : 0)
    if (boosters.current) {
      const s = boosters.current.userData as { t?: number }
      s.t = (s.t ?? 0) + ((exploded ? 1 : 0) - (s.t ?? 0)) * k
      for (const child of boosters.current.children) {
        const a = child.userData.angle as number | undefined
        if (a === undefined) continue
        const r = bShape.x + EXPLODE.booster * (s.t ?? 0)
        child.position.set(Math.cos(a) * r, 0, Math.sin(a) * r)
      }
    }
  })

  const handlers = (part: DesignPart) => ({
    onClick: (e: ThreeEvent<MouseEvent>) => {
      if (e.delta > 4) return // was a drag
      e.stopPropagation()
      onSelect(part)
    },
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation()
      setHovered(part)
    },
    onPointerOut: () => setHovered((h) => (h === part ? null : h)),
  })

  const edge = (part: DesignPart) => (
    <Edges
      threshold={20}
      lineWidth={selected === part ? 2 : 1}
      color={selected === part ? accent.blue : text.ink}
      transparent
      opacity={selected === part ? 1 : hovered === part ? 0.7 : 0.4}
    />
  )

  // The capsule in orbit (Act IV): the launcher is long gone; it and its retro pack, enlarged to be seen.
  if (config.payloadId === 'capsule') {
    const k = DIM.kick
    return (
      <group>
        <group position={[0, SAT_ALONE.baseY, 0]} scale={SAT_ALONE.scale}>
          <group position={[0, -k.y0, 0]}>
            {config.retro && (
              <group ref={kick} {...handlers('kick')}>
                <mesh material={hardwareMaterial} geometry={geo('retro-pack', () => retroPackGeometry(0))}>
                  {edge('kick')}
                </mesh>
              </group>
            )}
            <group position={[0, k.y1, 0]} {...handlers('payload')}>
              <mesh material={shell === shellMaterial ? clayMaterial : shell} geometry={geo('capsule', capsuleGeometry)}>
                {edge('payload')}
              </mesh>
            </group>
          </group>
        </group>
        {callouts.payload && (
          <Callout y={SAT_ALONE.baseY + (k.y1 - k.y0 + CAPSULE_H / 2) * SAT_ALONE.scale} radius={CAPSULE_R * 0.7 * SAT_ALONE.scale} side="left" {...callouts.payload} />
        )}
        {callouts.kick && <Callout y={SAT_ALONE.baseY + ((k.caseY0 + k.caseY1) / 2 - k.y0) * SAT_ALONE.scale} radius={0.11 * SAT_ALONE.scale} side="right" {...callouts.kick} />}
      </group>
    )
  }

  // A satellite already on station (3.4): the launcher is long gone; it alone, enlarged to be seen.
  // Act VI: the Pathfinder probe out of its launcher is drawn the same way (its departure stage is not modelled here).
  if (config.sat || config.payloadId === 'probe') {
    const s = DIM.sat
    return (
      <group {...handlers('payload')}>
        <group position={[0, SAT_ALONE.baseY, 0]} scale={SAT_ALONE.scale}>
          <group position={[0, -s.y0, 0]}>
            <Satellite />
            {[-1, 1].flatMap((x) =>
              [-1, 1].map((z) => (
                <mesh
                  key={`${x}${z}`}
                  material={hardwareMaterial}
                  position={[x * s.w * 0.32, s.y0 - 0.014, z * s.w * 0.32]}
                  geometry={geo('sat-thruster', () => new THREE.CylinderGeometry(0.008, 0.018, 0.028, 12))}
                />
              )),
            )}
          </group>
        </group>
        {callouts.payload && (
          <Callout
            y={SAT_ALONE.baseY + (s.h / 2) * SAT_ALONE.scale}
            radius={(s.w / 2 + s.panelW + 0.02) * SAT_ALONE.scale}
            side="left"
            {...callouts.payload}
          />
        )}
        {callouts.kick && <Callout y={SAT_ALONE.baseY - 0.05} radius={s.w * 0.32 * SAT_ALONE.scale} side="right" {...callouts.kick} />}
      </group>
    )
  }

  return (
    <group>
      {/* Stage 1 */}
      <group {...handlers('s1')}>
        <mesh material={shell} position={[0, (DIM.s1.y0 + DIM.s1.y1) / 2, 0]} geometry={geo('s1-shell', () => new THREE.CylinderGeometry(DIM.s1.r, DIM.s1.r, DIM.s1.y1 - DIM.s1.y0, 48))}>
          {edge('s1')}
        </mesh>
        {showFuel && (
          <FuelMesh id="s1" fraction={config.s1.fuelFraction} r={DIM.s1.fuelR} y0={DIM.s1.fuelY0} h={DIM.s1.fuelH} />
        )}
        {S1_ENGINES.map(([x, z], i) => (
          <mesh key={i} material={hardwareMaterial} position={[x, 0, z]} geometry={geo('s1-bell', () => bellGeometry(0.22, 0.1, 0.045))} />
        ))}
        {/* Booster Back (4.4): landing legs folded up the side, grid fins on the interstage. */}
        {config.legs &&
          [0.25, 0.75, 1.25, 1.75].map((k) => (
            <group key={k}>
              <mesh material={hardwareMaterial} rotation={[0, k * Math.PI, 0]} position={[Math.cos(k * Math.PI) * (DIM.s1.r + 0.025), 0.34 + 0.45, -Math.sin(k * Math.PI) * (DIM.s1.r + 0.025)]} geometry={geo('leg-folded', () => new THREE.BoxGeometry(0.045, 0.9, 0.06))} />
              {/* Fins sit between the legs, folded flat against the interstage. */}
              <mesh material={hardwareMaterial} rotation={[0, (k - 0.25) * Math.PI, 0]} position={[Math.cos((k - 0.25) * Math.PI) * (DIM.inter.r1 + 0.02), DIM.inter.y1 - 0.12, -Math.sin((k - 0.25) * Math.PI) * (DIM.inter.r1 + 0.02)]} geometry={geo('fin-folded', () => new THREE.BoxGeometry(0.018, 0.13, 0.17))} />
            </group>
          ))}
        {callouts.s1 && <Callout y={1.3} radius={DIM.s1.r} side="right" {...callouts.s1} />}
      </group>

      {/* Interstage: the S1/S2 separation plane */}
      <group ref={inter}>
        <mesh material={shell} position={[0, (DIM.inter.y0 + DIM.inter.y1) / 2, 0]} {...handlers('s1')} geometry={geo('inter', () => new THREE.CylinderGeometry(DIM.inter.r1, DIM.inter.r0, DIM.inter.y1 - DIM.inter.y0, 48, 1, true))} />
        <SeparationRing y={DIM.inter.y0} r={DIM.inter.r0 + 0.012} />
        {callouts.planes && <Callout y={DIM.inter.y0} radius={DIM.inter.r0} side="left" {...callouts.planes} />}
      </group>

      {/* Stage 2 */}
      <group ref={s2} {...handlers('s2')}>
        <mesh material={shell} position={[0, (DIM.s2.y0 + DIM.s2.y1) / 2, 0]} geometry={geo('s2-shell', () => new THREE.CylinderGeometry(DIM.s2.r, DIM.s2.r, DIM.s2.y1 - DIM.s2.y0, 48))}>
          {edge('s2')}
        </mesh>
        {showFuel && (
          <FuelMesh id="s2" fraction={config.s2.fuelFraction} r={DIM.s2.fuelR} y0={DIM.s2.fuelY0} h={DIM.s2.fuelH} />
        )}
        <mesh material={hardwareMaterial} position={[0, DIM.s2.bellY0, 0]} geometry={geo('s2-bell', () => bellGeometry(0.26, 0.17, 0.06))} />
        {callouts.s2 && <Callout y={3.2} radius={DIM.s2.r} side="right" {...callouts.s2} />}
      </group>

      {/* Kick motor (Act III on): on the adapter, under the satellite */}
      {kickFitted && (
        <group ref={kick} {...handlers('kick')}>
          <mesh material={hardwareMaterial} geometry={config.tug ? geo('tug', () => tugGeometry(0)) : geo('kick-motor', () => kickMotorGeometry(0))}>
            {edge('kick')}
          </mesh>
          {callouts.kick && <Callout y={(DIM.kick.caseY0 + DIM.kick.caseY1) / 2} radius={config.tug ? TUG_R : DIM.kick.r} side="left" {...callouts.kick} />}
        </group>
      )}

      {/* Payload: adapter and the Relay-1 satellite */}
      <group ref={payload} {...handlers('payload')}>
        <mesh material={hardwareMaterial} position={[0, (DIM.adapter.y0 + DIM.adapter.y1) / 2, 0]} geometry={geo('adapter', () => new THREE.CylinderGeometry(DIM.adapter.r1, DIM.adapter.r0, DIM.adapter.y1 - DIM.adapter.y0, 32))} />
        <group position={[0, lift, 0]}>
          {pl ? <PayloadModel model={plModel!} count={config.dispenser?.count} /> : <Satellite />}
        </group>
        {callouts.payload && (
          <Callout y={pl ? DIM.sat.y0 + pl.h * 0.6 + lift : 4.1 + lift} radius={pl ? pl.r : DIM.sat.w / 2 + DIM.sat.panelW + 0.02} side="right" {...callouts.payload} />
        )}
      </group>

      {/* Fairing (nose cone) */}
      <group ref={nose}>
        <mesh material={shell} position={[0, DIM.nose.y0, 0]} {...handlers('payload')} geometry={geo('nose', () => noseGeometry(DIM.nose.r, DIM.nose.y1 - DIM.nose.y0))}>
          {edge('payload')}
        </mesh>
      </group>

      {/* Boosters */}
      {bCount > 0 && (
        <group ref={boosters} key={`${bVariant}-${bCount}`} {...handlers('boosters')}>
          {angles.map((a, i) => (
            <group key={i} userData={{ angle: a }} position={[Math.cos(a) * bShape.x, 0, Math.sin(a) * bShape.x]}>
              {bVariant === 'standard' ? (
                <Booster shell={shell} showFuel={showFuel} edges={edge('boosters')} />
              ) : (
                <BoosterOf variant={bVariant} shell={shell} showFuel={showFuel} edges={edge('boosters')} />
              )}
            </group>
          ))}
        </group>
      )}
      {bCount > 0 && callouts.boosters && (
        // Outside the animated group: points at the outermost booster on the left.
        <Callout
          y={0.9}
          radius={bShape.x + bShape.r + (exploded ? EXPLODE.booster : 0)}
          side="left"
          {...callouts.boosters}
        />
      )}
    </group>
  )
}

function FuelMesh({ id, fraction, r, y0, h }: { id: keyof typeof fuelMaterials; fraction: number; r: number; y0: number; h: number }) {
  if (fraction <= 0.001) return null
  const fh = h * fraction
  return (
    <mesh material={fuelMaterials[id]} position={[0, y0 + fh / 2, 0]} scale={[1, fh, 1]} geometry={geo(`fuel-${r}`, () => new THREE.CylinderGeometry(r, r, 1, 40))} />
  )
}

function Booster({ shell, showFuel, edges }: { shell: THREE.Material; showFuel: boolean; edges: ReactNode }) {
  const b = DIM.booster
  return (
    <group>
      <mesh material={shell} position={[0, (b.y0 + b.y1) / 2, 0]} geometry={geo('b-shell', () => new THREE.CylinderGeometry(b.r, b.r, b.y1 - b.y0, 32))}>
        {edges}
      </mesh>
      <mesh material={shell} position={[0, b.y1, 0]} geometry={geo('b-nose', () => noseGeometry(b.r, b.noseTop - b.y1))} />
      {showFuel && (
        <mesh material={fuelMaterials.boosters} position={[0, b.fuelY0 + b.fuelH / 2, 0]} geometry={geo('b-fuel', () => new THREE.CylinderGeometry(b.fuelR, b.fuelR, b.fuelH, 24))} />
      )}
      <mesh material={hardwareMaterial} geometry={geo('b-bell', () => bellGeometry(0.22, 0.12, 0.06))} />
    </group>
  )
}

/** A builder booster kind or the heavy strap-on: shell, grain or kerolox column, and its engines. */
function BoosterOf({ variant, shell, showFuel, edges }: { variant: BoosterVariant; shell: THREE.Material; showFuel: boolean; edges: ReactNode }) {
  const liquid = boosterShape(variant).liquid
  return (
    <group>
      <mesh material={shell} geometry={boosterGeoms.shell(variant)}>
        {edges}
      </mesh>
      {showFuel && <mesh material={liquid ? fuelMaterials.s1 : fuelMaterials.boosters} geometry={boosterGeoms.fuel(variant)} />}
      <mesh material={hardwareMaterial} geometry={boosterGeoms.bells(variant)} />
    </group>
  )
}

function Satellite() {
  const s = DIM.sat
  const cy = s.y0 + s.h / 2
  return (
    <group position={[0, cy, 0]}>
      <mesh material={clayMaterial} geometry={geo('sat-body', () => new THREE.BoxGeometry(s.w, s.h, s.w))} />
      {[-1, 1].map((side) => (
        <mesh key={side} material={panelMaterial} position={[side * (s.w / 2 + s.panelW / 2 + 0.015), 0, 0]} geometry={geo('sat-panel', () => new THREE.BoxGeometry(s.panelW, s.panelH, 0.015))} />
      ))}
      <mesh material={clayMaterial} position={[0, s.h / 2 + 0.03, 0]} geometry={geo('sat-dish', () => new THREE.CylinderGeometry(0.09, 0.03, 0.04, 24))} />
    </group>
  )
}

function SeparationRing({ y, r }: { y: number; r: number }) {
  return (
    <mesh position={[0, y, 0]} rotation={[Math.PI / 2, 0, 0]} geometry={geo(`sep-${r}`, () => new THREE.TorusGeometry(r, 0.008, 6, 64))}>
      <meshBasicMaterial color={text.ink} transparent opacity={0.45} />
    </mesh>
  )
}
