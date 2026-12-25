import { forwardRef, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { pressureRatio } from '@/sim/atmosphere'
import { chuteInflation } from '@/sim/capsule'
import { useFlight } from '@/store/flight'
import { clayMaterial, fuelMaterials, hardwareMaterial, panelMaterial } from '../materials'
import { DIM } from '../rocketGeometry'
import {
  boosterAngles,
  boosterX,
  CAPSULE_H,
  CAPSULE_R,
  canopyGeometry,
  canopyLines,
  capsuleGeometry,
  flameMaterial,
  flightShell,
  fuelColumnCentred,
  geoms,
  outlineMaterial,
  plasmaGeometry,
  retroPackGeometry,
  satLift,
} from './rocketParts'
import { accent, text } from '@/styles/tokens'
import { geo } from '../rocketGeometry'
import { liquidHeight } from '@/sim/layout'
import { S_TRUE } from './view'
import { boosterRingGeoms, boosterShape, boosterVariantOf, payloadModelOf, tugGeometry } from '../partModels'
import { PayloadModel } from '../PayloadModel'

/** Outline hull scale: widened about the axis only, so it stays centred on its part. */
const HULL_GROW = 1.14
const HULL: [number, number, number] = [HULL_GROW, 1, HULL_GROW]

/** Flame sizes in model units: [radius, length]. */
const FLAME = {
  s1: [0.36, 2.4],
  booster: [0.13, 1.8],
  s2: [0.17, 1.4],
  kick: [0.05, 0.6],
  // Four 22 N hydrazine thrusters: a wisp.
  sat: [0.025, 0.28],
  // Three 6 kN solids under the capsule: one plume for the pack.
  retro: [0.09, 0.7],
} as const

/** Capsule (Act IV): ablator, plasma and canopies. */
const shieldMaterial = new THREE.MeshStandardMaterial({ color: '#8A7F74', roughness: 0.9, metalness: 0 })
const plasmaMaterial = new THREE.MeshBasicMaterial({ color: accent.orange, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })
const canopyMaterial = new THREE.MeshStandardMaterial({ color: accent.orange, roughness: 0.8, metalness: 0, side: THREE.DoubleSide })
const lineMaterial = new THREE.LineBasicMaterial({ color: text.ink, transparent: true, opacity: 0.55 })
/** Heat flux at which the sheath is fully lit, W/m². */
const PLASMA_FULL = 4e5

/** Booster Back (4.4): four legs hinged at the base of Stage 1, folded up its side, and four grid fins on the interstage. */
// Deployed, the feet sit level with the engine exits (y = 0), where the sim puts the ground.
const LEG = { hingeY: 0.34, length: 0.9, deployed: (114 * Math.PI) / 180 }
const LEG_ANGLES = [0.25, 0.75, 1.25, 1.75].map((k) => k * Math.PI)
const FIN_ANGLES = [0, 0.5, 1, 1.5].map((k) => k * Math.PI)
const legGeometry = () => new THREE.BoxGeometry(0.045, LEG.length, 0.045).translate(0, LEG.length / 2, 0)
/** Act V: four RCS quad blocks at mid-height on the satellite's sides (model units). */
function rcsQuadsGeometry(): THREE.BufferGeometry {
  const y = DIM.sat.y0 + DIM.sat.h * 0.55
  const o = DIM.sat.w / 2 + 0.012
  const parts = [
    [o, 0],
    [-o, 0],
    [0, o],
    [0, -o],
  ].map(([x, z]) => new THREE.BoxGeometry(0.024, 0.05, 0.024).translate(x!, y, z!))
  return mergeGeometries(parts)!
}

/** Act V: the docking port ring on the satellite's nose (its face at LAYOUT.payload.top + 0.4 m). */
function dockPortGeometry(): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(0.055, 0.07, 0.04, 20).translate(0, DIM.sat.y0 + DIM.sat.h + 0.02, 0)
}

const finGeometry = () => new THREE.BoxGeometry(0.17, 0.13, 0.018).translate(0.085, 0, 0)

/** Liquid band: a thin translucent disc across the tank at the liquid's surface, tilting with the column. */
const BAND_H = 0.03
const bandGeometry = (id: 's1' | 's2') => geo(`fl-liquid-band-${id}`, () => new THREE.CylinderGeometry(DIM[id].r * 0.96, DIM[id].r * 0.96, BAND_H, 28))
/** The fuel's colour, lightened so the surface reads against its own column. */
const bandMaterial = (c: THREE.Color) => new THREE.MeshBasicMaterial({ color: c.clone().lerp(new THREE.Color('#FFFFFF'), 0.5), transparent: true, opacity: 0.75, depthWrite: false })
const bandMaterials = { s1: bandMaterial(fuelMaterials.s1.color), s2: bandMaterial(fuelMaterials.s2.color) }
const bandTop = new THREE.Vector3()

/**
 * The flying rocket, driven by sim state every frame: parts drop away as
 * they separate, fuel columns drain, flames flicker while stages burn.
 * The forwarded ref is the outer group; its owner places it.
 */
export const RocketModel = forwardRef<THREE.Group>(function RocketModel(_props, ref) {
  const session = useFlight((s) => s.session)
  // 10.1: heavy boosters fly in place of the standard ones.
  const heavyN = session?.config.heavyBoosters ?? 0
  const heavy = heavyN > 0
  const n = heavy ? heavyN : (session?.config.boosterCount ?? 0)
  // Builder strap-on kinds (small, large, liquid), the tug and the builder payloads draw from their own models.
  const bVariant = session ? boosterVariantOf(session.config) : 'standard'
  const kindB = !heavy && bVariant !== 'standard' ? bVariant : null
  const kindShape = kindB ? boosterShape(kindB) : null
  const tugFitted = Boolean(session?.config.tug)
  const plModel = session ? payloadModelOf(session.config) : null
  // 8.3: Kite-7's drag sail.
  const sailFitted = session?.config.sail === true
  const kickFitted = Boolean(session?.spec.kick)
  const lift = satLift(kickFitted)
  const capsule = session?.config.payloadId === 'capsule'
  const legsFitted = Boolean(session?.config.legs)
  // Act V: four translation quads round Relay-1's body, and a docking port on its nose.
  const rcsFitted = Boolean(session?.config.rcs)
  const dockFitted = Boolean(session?.config.dock)

  const inner = useRef<THREE.Group>(null)
  const boosters = useRef<THREE.Group>(null)
  const s1 = useRef<THREE.Group>(null)
  const s2 = useRef<THREE.Group>(null)
  const adapter = useRef<THREE.Mesh>(null)
  const nose = useRef<THREE.Group>(null)
  const s1Fuel = useRef<THREE.Mesh>(null)
  const s2Fuel = useRef<THREE.Mesh>(null)
  const bFuel = useRef<THREE.Mesh>(null)
  const s1Band = useRef<THREE.Mesh>(null)
  const s2Band = useRef<THREE.Mesh>(null)
  const s1Flame = useRef<THREE.Mesh>(null)
  const s2Flame = useRef<THREE.Mesh>(null)
  const kick = useRef<THREE.Group>(null)
  const kickFlame = useRef<THREE.Mesh>(null)
  const satFlame = useRef<THREE.Mesh>(null)
  const bFlames = useRef<THREE.Group>(null)
  const plasma = useRef<THREE.Mesh>(null)
  const drogues = useRef<THREE.Group>(null)
  const mains = useRef<THREE.Group>(null)
  const payload = useRef<THREE.Group>(null)
  const legs = useRef<THREE.Group>(null)
  const fins = useRef<THREE.Group>(null)
  /** Leg swing now, rad (0 folded): it eases out over a second or so. */
  const legSwing = useRef(0)

  useFrame((_, dt) => {
    const sess = useFlight.getState().session
    if (!sess || !inner.current) return
    const sim = sess.sim
    const s = sim.state
    inner.current.visible = !s.crashed

    const show = (o: THREE.Object3D | null, v: boolean) => {
      if (o) o.visible = v
    }
    show(boosters.current, s.stages.boosters.attached && n > 0)
    show(s1.current, s.stages.s1.attached)
    show(s2.current, s.stages.s2.attached)
    show(adapter.current, s.stages.s2.attached)
    show(kick.current, s.stages.kick.attached)
    show(nose.current, s.fairingAttached)
    // The booster flying home left Stage 2 and the payload behind.
    show(payload.current, !s.booster.active)

    // Legs swing down with the landing burn; the grid fins stand out once the booster flies alone.
    if (legs.current) {
      const target = s.booster.legs ? LEG.deployed : 0
      legSwing.current += (target - legSwing.current) * Math.min(1, dt * 2.5)
      for (const arm of legs.current.children) {
        const hinge = arm.children[0]
        if (hinge) hinge.rotation.z = -legSwing.current
      }
    }
    if (fins.current) fins.current.scale.set(s.booster.active ? 1 : 0.12, 1, s.booster.active ? 1 : 0.12)

    // Liquids: the column sits where the sim says the propellant is (on the
    // tank bottom under thrust, floating in a coast) and leans with the slosh.
    const liquid = (mesh: THREE.Mesh | null, id: 's1' | 's2') => {
      if (!mesh) return
      const spec = sim.stageSpec(id)
      const fill = spec ? s.stages[id].fuel / spec.fuelCapacity : 0
      const h = liquidHeight(id, fill)
      mesh.visible = h > 0.02
      const L = s.liquid[id]
      mesh.position.set(L.dx / S_TRUE, L.u / S_TRUE, L.dz / S_TRUE)
      mesh.scale.y = Math.max(1e-3, h / S_TRUE)
      const tilt = (x: number) => Math.max(-0.35, Math.min(0.35, x * 0.5))
      mesh.rotation.set(tilt(L.dz), 0, -tilt(L.dx))
    }
    liquid(s1Fuel.current, 's1')
    liquid(s2Fuel.current, 's2')
    // The band marks the surface on the tank's axis, leaning as the column leans; none while the liquid floats.
    const floating = sim.propellantFloating()
    const band = (mesh: THREE.Mesh | null, column: THREE.Mesh | null) => {
      if (!mesh || !column) return
      mesh.visible = column.visible && !floating
      if (!mesh.visible) return
      column.updateMatrix()
      bandTop.set(0, 0.5, 0).applyMatrix4(column.matrix)
      mesh.position.set(0, bandTop.y, 0)
      mesh.rotation.copy(column.rotation)
    }
    band(s1Band.current, s1Fuel.current)
    band(s2Band.current, s2Fuel.current)
    if (bFuel.current) {
      const spec = sim.stageSpec('boosters')
      const f = spec && spec.fuelMass > 0 ? s.stages.boosters.fuel / spec.fuelMass : 0
      const loaded = spec ? spec.fuelMass / spec.fuelCapacity : 0
      bFuel.current.visible = f * loaded > 0.002
      bFuel.current.scale.y = Math.max(1e-3, (kindShape?.fuelH ?? DIM.booster.fuelH) * f * loaded)
    }

    // Flames: flicker every frame; liquids follow the throttle; plumes widen in thin air.
    const widen = 1 + 1.6 * (1 - pressureRatio(sim.altitude))
    const lq = 0.35 + 0.65 * s.throttle
    const flame = (o: THREE.Object3D | null, burning: boolean, r: number, len: number, k: number) => {
      if (!o) return
      o.visible = burning
      if (!burning) return
      const flick = 0.86 + 0.22 * Math.random()
      o.scale.set(r * widen, len * k * flick, r * widen)
    }
    // Coming home three of the nine engines light: a narrower plume.
    const s1Share = sim.engineShare('s1')
    flame(s1Flame.current, sim.isBurning('s1'), FLAME.s1[0] * (0.4 + 0.6 * s1Share), FLAME.s1[1] * (0.6 + 0.4 * s1Share), lq)
    flame(s2Flame.current, sim.isBurning('s2'), FLAME.s2[0], FLAME.s2[1], lq)
    const kf = sim.hasRetro ? FLAME.retro : FLAME.kick
    flame(kickFlame.current, sim.isBurning('kick'), kf[0], kf[1], 1)
    flame(satFlame.current, sim.isBurning('sat'), FLAME.sat[0], FLAME.sat[1], lq)
    // A starved engine (full-fluid levels) sputters: the plume shrinks with the feed, and goes out at none.
    for (const [o, id] of [[s1Flame.current, 's1'], [s2Flame.current, 's2']] as const) {
      const f = sim.feedFactor(id)
      if (o && o.visible && f < 1) {
        o.visible = f > 0
        o.scale.y *= f
      }
    }
    const bBurn = sim.isBurning('boosters')
    if (bFlames.current) {
      bFlames.current.visible = bBurn
      for (const child of bFlames.current.children) flame(child, bBurn, FLAME.booster[0], FLAME.booster[1], 1)
    }

    // Capsule: the sheath glows with the heat flux; canopies open out with their inflation.
    if (plasma.current) {
      const k = Math.min(1, Math.pow(s.capsule.heatFlux / PLASMA_FULL, 0.7))
      plasma.current.visible = k > 0.02
      plasmaMaterial.opacity = 0.75 * k
      plasma.current.scale.set(1, 0.7 + 0.6 * k * (0.9 + 0.2 * Math.random()), 1)
    }
    const canopy = (g: THREE.Group | null, id: 'drogue' | 'mains') => {
      if (!g) return
      const c = s.capsule.chutes[id]
      g.visible = c.phase === 'open'
      if (!g.visible) return
      // Area grows as the square of the inflation time: the radius in proportion to it.
      const r = Math.max(0.12, Math.sqrt(chuteInflation(id, s.t - c.t0)))
      g.scale.set(r, 0.75 + 0.25 * r, r)
    }
    canopy(drogues.current, 'drogue')
    canopy(mains.current, 'mains')
  })

  const fuelY = (y0: number) => [0, y0, 0] as [number, number, number]

  return (
    <group ref={ref}>
      <group ref={inner}>
        {/* Stage 1 with interstage */}
        <group ref={s1}>
          <mesh geometry={geoms.s1Shell()} material={flightShell} renderOrder={1} />
          <mesh geometry={geoms.s1Shell()} material={outlineMaterial} scale={HULL} renderOrder={2} />
          <mesh ref={s1Fuel} geometry={fuelColumnCentred(DIM.s1.fuelR)} material={fuelMaterials.s1} />
          <mesh ref={s1Band} geometry={bandGeometry('s1')} material={bandMaterials.s1} />
          <mesh geometry={geoms.s1Engines()} material={hardwareMaterial} />
          <mesh geometry={geoms.inter()} material={flightShell} renderOrder={1} />
          <mesh ref={s1Flame} geometry={geoms.flame()} material={flameMaterial} renderOrder={3} />
          {legsFitted && (
            <>
              <group ref={legs}>
                {LEG_ANGLES.map((a) => (
                  <group key={a} rotation={[0, a, 0]}>
                    <group position={[DIM.s1.r, LEG.hingeY, 0]}>
                      <mesh geometry={geo('fl-leg', legGeometry)} material={hardwareMaterial} />
                    </group>
                  </group>
                ))}
              </group>
              <group ref={fins}>
                {FIN_ANGLES.map((a) => (
                  <group key={a} rotation={[0, a, 0]}>
                    <mesh geometry={geo('fl-fin', finGeometry)} material={hardwareMaterial} position={[DIM.inter.r1, DIM.inter.y1 - 0.1, 0]} />
                  </group>
                ))}
              </group>
            </>
          )}
        </group>

        {/* Stage 2 */}
        <group ref={s2}>
          <mesh geometry={geoms.s2Shell()} material={flightShell} renderOrder={1} />
          <mesh geometry={geoms.s2Shell()} material={outlineMaterial} scale={HULL} renderOrder={2} />
          <mesh ref={s2Fuel} geometry={fuelColumnCentred(DIM.s2.fuelR)} material={fuelMaterials.s2} />
          <mesh ref={s2Band} geometry={bandGeometry('s2')} material={bandMaterials.s2} />
          <mesh geometry={geoms.s2Bell()} material={hardwareMaterial} />
          <mesh ref={s2Flame} geometry={geoms.flame()} material={flameMaterial} position={[0, DIM.s2.bellY0, 0]} renderOrder={3} />
        </group>

        {/* Kick motor (Act III on): the satellite rides on top of it */}
        {kickFitted && (
          <group ref={kick}>
            <mesh geometry={capsule ? geo('fl-retro', () => retroPackGeometry(0)) : tugFitted ? geo('fl-tug', () => tugGeometry(0)) : geoms.kick()} material={hardwareMaterial} />
            <mesh ref={kickFlame} geometry={geoms.flame()} material={flameMaterial} position={[0, DIM.kick.y0, 0]} renderOrder={3} />
          </group>
        )}

        {/* Payload */}
        <mesh ref={adapter} geometry={geoms.adapter()} material={hardwareMaterial} />
        <group ref={payload} position={[0, lift, 0]}>
          {capsule ? (
            <group position={[0, DIM.sat.y0, 0]}>
              <mesh geometry={geo('fl-capsule', capsuleGeometry)} material={clayMaterial} />
              <mesh geometry={geo('fl-shield', () => new THREE.CircleGeometry(CAPSULE_R * 0.99, 40).rotateX(Math.PI / 2).translate(0, -0.012, 0))} material={shieldMaterial} />
              <mesh ref={plasma} geometry={geo('fl-plasma', plasmaGeometry)} material={plasmaMaterial} visible={false} renderOrder={3} />
              <group ref={drogues} position={[0, CAPSULE_H, 0]} visible={false}>
                <mesh geometry={geo('fl-drogues', () => canopyGeometry('drogue'))} material={canopyMaterial} />
                <lineSegments geometry={geo('fl-drogue-lines', () => canopyLines('drogue'))} material={lineMaterial} />
              </group>
              <group ref={mains} position={[0, CAPSULE_H, 0]} visible={false}>
                <mesh geometry={geo('fl-mains', () => canopyGeometry('mains'))} material={canopyMaterial} />
                <lineSegments geometry={geo('fl-main-lines', () => canopyLines('mains'))} material={lineMaterial} />
              </group>
            </group>
          ) : plModel ? (
            <PayloadModel model={plModel} count={session?.config.dispenser?.count} />
          ) : (
            <>
              <mesh geometry={geoms.satBody()} material={clayMaterial} />
              <mesh geometry={geoms.satPanels()} material={panelMaterial} />
              {rcsFitted && <mesh geometry={geo('fl-rcs-quads', rcsQuadsGeometry)} material={hardwareMaterial} />}
              {dockFitted && <mesh geometry={geo('fl-dock-port', dockPortGeometry)} material={hardwareMaterial} />}
              {sailFitted && <mesh geometry={geoms.sail()} material={canopyMaterial} />}
            </>
          )}
          <mesh ref={satFlame} geometry={geoms.flame()} material={flameMaterial} position={[0, DIM.sat.y0, 0]} renderOrder={3} visible={false} />
        </group>

        {/* Fairing */}
        <group ref={nose}>
          <mesh geometry={geoms.nose()} material={flightShell} renderOrder={1} />
          <mesh geometry={geoms.nose()} material={outlineMaterial} scale={HULL} renderOrder={2} />
        </group>

        {/* Boosters */}
        {n > 0 && kindB && kindShape && (
          <group ref={boosters} key={`${kindB}-${n}`}>
            <mesh geometry={boosterRingGeoms.shells(kindB, boosterAngles(n))} material={flightShell} renderOrder={1} />
            <mesh geometry={boosterRingGeoms.shells(kindB, boosterAngles(n), HULL_GROW)} material={outlineMaterial} renderOrder={2} />
            <mesh ref={bFuel} geometry={boosterRingGeoms.fuel(kindB, boosterAngles(n))} material={kindShape.liquid ? fuelMaterials.s1 : fuelMaterials.boosters} position={fuelY(kindShape.fuelY0)} />
            <mesh geometry={boosterRingGeoms.bells(kindB, boosterAngles(n))} material={hardwareMaterial} />
            <group ref={bFlames}>
              {boosterAngles(n).map((a) => (
                <mesh key={a} geometry={geoms.flame()} material={flameMaterial} position={[Math.cos(a) * kindShape.x, 0, Math.sin(a) * kindShape.x]} renderOrder={3} />
              ))}
            </group>
          </group>
        )}
        {n > 0 && !kindB && (
          <group ref={boosters} key={n}>
            <mesh geometry={geoms.boosterShells(n, 1, heavy)} material={flightShell} renderOrder={1} />
            <mesh geometry={geoms.boosterShells(n, HULL_GROW, heavy)} material={outlineMaterial} renderOrder={2} />
            <mesh ref={bFuel} geometry={geoms.boosterFuel(n, heavy)} material={fuelMaterials.boosters} position={fuelY(DIM.booster.fuelY0)} />
            <mesh geometry={geoms.boosterBells(n, heavy)} material={hardwareMaterial} />
            <group ref={bFlames}>
              {boosterAngles(n).map((a) => (
                <mesh
                  key={a}
                  geometry={geoms.flame()}
                  material={flameMaterial}
                  position={[Math.cos(a) * boosterX(heavy), 0, Math.sin(a) * boosterX(heavy)]}
                  renderOrder={3}
                />
              ))}
            </group>
          </group>
        )}
      </group>
    </group>
  )
})
