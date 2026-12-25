/**
 * Act VII: the lander on the Design turntable, in place of the rocket.
 * Same cheap geometry as the Launch view (landerGeometry.ts), scaled to the
 * turntable. Solid shows the craft as it arrives (Kite and Lantern sealed in
 * their aeroshell); Transparent ghosts the shell; Exploded pulls the parts
 * apart in the order they come off.
 */
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { ENGINES } from '@/sim/parts'
import { LANDERS } from '@/sim/lander'
import type { VehicleConfig } from '@/sim/vehicle'
import type { ViewMode } from '@/store/design'
import { Callout } from './Callout'
import { craftGeometry, LANDER_MAT } from './landerGeometry'

/** Height of the model on the turntable, scene units. */
const MODEL_H = 2.3

const GHOST = {
  shield: new THREE.MeshLambertMaterial({ color: '#7C4A2D', transparent: true, opacity: 0.25, depthWrite: false }),
  backshell: new THREE.MeshLambertMaterial({ color: '#E5E7EB', transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
}
const SHELL_MAT = new THREE.MeshLambertMaterial({ color: '#E5E7EB', side: THREE.DoubleSide })

export function LanderModel({ config, mode }: { config: VehicleConfig; mode: ViewMode }) {
  const l = config.lander!
  const spec = LANDERS[l.kind]
  const g = useMemo(() => craftGeometry(l.kind), [l.kind])
  useEffect(() => () => {
    for (const x of [g.descent, g.legs, g.upper, g.shield, g.backshell]) x?.dispose()
  }, [g])

  // Fit the taller of the height and the aeroshell (a wide, flat probe would otherwise fill the view).
  const k = MODEL_H / Math.max(g.height, 0.8 * (spec.aeroshell?.diameter ?? 0))
  const exploded = mode === 'exploded'
  const shell = Boolean(g.shield)
  // Exploded: the cabin lifts off its descent stage; a shelled craft drops its shield and loses its backshell upward.
  const lift = exploded ? (shell ? 1.1 : 1.4) : 0
  const base = exploded && shell ? 0.7 / k : 0
  const sealed = shell && mode === 'solid'
  const descentKg = spec.descent ? Math.round(l.descentFill * spec.descent.capacity) : 0
  const ascentKg = spec.ascent ? Math.round(l.ascentFill * spec.ascent.capacity) : 0
  const eng = spec.descent ? ENGINES[spec.descent.engine] : null
  const kN = (n: number) => `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)} kN`

  return (
    <group scale={k} position={[0, 0, 0]}>
      <group position={[0, base, 0]}>
        {!sealed && <mesh geometry={g.descent} material={LANDER_MAT.gold} />}
        {!shell && <mesh geometry={g.legs} material={LANDER_MAT.dark} />}
        {!sealed && <mesh geometry={g.upper} material={LANDER_MAT.light} position={[0, l.kind === 'heron' ? lift / k : 0, 0]} />}
        {g.shield && <mesh geometry={g.shield} material={mode === 'transparent' ? GHOST.shield : LANDER_MAT.shield} position={[0, exploded ? -0.6 / k : 0, 0]} />}
        {g.backshell && <mesh geometry={g.backshell} material={mode === 'transparent' ? GHOST.backshell : SHELL_MAT} position={[0, lift / k, 0]} />}
      </group>
      {l.kind === 'heron' ? (
        <>
          <Callout y={3.7 + lift / k} radius={1.4} side="left" title="Heron ascent stage" sub={`${kN(ENGINES.ascent.thrustVac)} · Isp ${ENGINES.ascent.ispVac} s · ${ascentKg.toLocaleString('en-US')} kg`} />
          <Callout y={1.4} radius={2.1} side="left" title="Descent stage · legs, radar" sub={`${kN(eng!.thrustVac)} · 10–100% · ${descentKg.toLocaleString('en-US')} kg`} />
        </>
      ) : (
        <>
          <Callout y={base + (exploded ? 0.3 : 1.0) * g.height + lift / k} radius={(spec.aeroshell!.diameter / 2) * 0.6} side="left" title={`${spec.name} · ${spec.aeroshell!.diameter} m aeroshell`} sub={spec.canopies.length === 1 ? `${spec.canopies[0]!.name} ${spec.canopies[0]!.diameter} m` : `${spec.canopies.length} canopies in the back cover`} />
          {eng ? (
            <Callout y={base + 0.85} radius={0.75} side="left" title="Lander" sub={`${kN(eng.thrustVac)} · 10–100% · ${descentKg} kg · radar`} />
          ) : (
            <Callout y={base + 0.75} radius={0.3} side="left" title="Probe" sub="no engine · battery, instruments" />
          )}
          <Callout y={base + (exploded ? -0.6 / k : 0)} radius={(spec.aeroshell!.diameter / 2) * 0.9} side="left" title="Heat shield" sub="dropped under the canopy" />
        </>
      )}
    </group>
  )
}
