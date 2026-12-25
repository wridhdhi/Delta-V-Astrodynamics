import { clayMaterial, hardwareMaterial, panelMaterial } from './materials'
import { payloadGeoms, type ModelledPayload } from './partModels'
import { DIM } from './rocketGeometry'

/** A builder payload to scale on the seat (Design and Launch views): body, arrays and hardware. */
export function PayloadModel({ model, count }: { model: ModelledPayload; count?: number }) {
  const g = payloadGeoms(model, DIM.sat.y0, count)
  return (
    <group>
      <mesh material={clayMaterial} geometry={g.body} />
      {g.panels && <mesh material={panelMaterial} geometry={g.panels} />}
      {g.hardware && <mesh material={hardwareMaterial} geometry={g.hardware} />}
    </group>
  )
}
