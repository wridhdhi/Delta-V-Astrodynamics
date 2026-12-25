import { Badge } from '@/components/ui/badge'
import { G0 } from '@/sim/constants'
import { useDesignDerived } from '@/store/design'
import { fmtBurn, fmtKms, fmtTonnes } from '../format'

/**
 * Act VI: the stack of a voyage. The launcher is long gone: the Pathfinder
 * probe on its departure stage (as the level loads it) and its own ion
 * engine. Δv by the rocket equation on these masses only.
 */
export function VoyageStack() {
  const d = useDesignDerived()
  const dep = d.spec.kick
  const ion = d.spec.sat
  const thrust = dep && dep.fuelMass > 0 ? dep.thrustVac : (ion?.thrustVac ?? 0)
  return (
    <section className="hud-card absolute right-3 top-16 flex h-[520px] w-80 flex-col gap-2.5 p-4" aria-label="Stack">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Stack</h2>
        <span className="text-xs text-muted">Out of the launcher · the probe flies on</span>
      </div>
      <div className="hud-row flex flex-col gap-1 px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">{d.spec.payloadName}</span>
          <Badge dot="emerald">{dep || ion?.engine.id === 'ion' ? 'Probe' : 'Satellite'}</Badge>
        </div>
        <span className="text-xs text-muted">{fmtTonnes(d.spec.payloadMass)} dry · {ion?.engine.id === 'ion' ? "radio, power, the ion engine's xenon below" : dep ? 'radio, power' : 'on station: its thrusters and RCS quads below'}</span>
      </div>
      {ion && (
        <div className="hud-row flex flex-col gap-1.5 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">{ion.engine.id === 'ion' ? 'Ion engine' : 'Thrusters'} · {ion.engine.name}</span>
            <span className="text-xs text-muted">
              {ion.thrustVac} N · Isp {ion.engine.ispVac.toLocaleString('en-US')} s
            </span>
          </div>
          <div className="flex justify-between text-xs text-muted">
            <span>{ion.engine.id === 'ion' ? 'Xenon' : 'Hydrazine'} {Math.round(ion.fuelMass)} kg · full</span>
            <span>Δv {fmtKms(d.byStage.sat.dv, 2)} km/s</span>
          </div>
          {ion.engine.id === 'ion' && <span className="text-xs text-muted">a = F/m ≈ {((ion.thrustVac / Math.max(1, d.massKg - (dep ? dep.dryMass + dep.fuelMass : 0))) * 1000).toFixed(2)} mm/s²: days of thrust per 100 m/s</span>}
        </div>
      )}
      {dep && (
        <div className="hud-row flex flex-col gap-1.5 p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">{dep.engine.id === 'fusion' ? 'Fusion stage' : 'Departure stage'} · {dep.engine.name}</span>
            <span className="text-xs text-muted">
              {Math.round(dep.thrustVac / 1000)} kN · Isp {dep.engine.ispVac} s
            </span>
          </div>
          <div className="flex justify-between text-xs text-muted">
            <span>
              Load {fmtTonnes(dep.fuelMass)} of {fmtTonnes(dep.fuelCapacity)} · fixed
            </span>
            <span>Δv {fmtKms(d.byStage.kick.dv, 3)} km/s</span>
          </div>
          <span className="text-xs text-muted">Relights for each burn; drop it with J once spent.</span>
          {dep.engine.id === 'fusion' && <span className="text-xs font-semibold text-red">Fiction: no fusion drive exists. Isp {dep.engine.ispVac.toLocaleString('en-US')} s is a game number.</span>}
        </div>
      )}
      <p className="px-1 text-xs text-muted">
        {dep?.engine.id === 'fusion' ? 'No launcher: the probe is already at the star.' : 'The launcher left this stack in its parking orbit.'} The planner below picks the burns; Δv here is v_e ln(m₀/m_f) with v_e = Isp·g₀ ({G0} m/s²).
      </p>
      <div className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-2.5">
        <Stat label="Mass" value={fmtTonnes(d.massKg)} />
        <Stat label="Thrust" value={thrust >= 1000 ? `${Math.round(thrust / 1000)} kN` : `${thrust} N`} />
        <Stat label="Burn" value={fmtBurn(dep && dep.mdot > 0 ? dep.fuelMass / dep.mdot : d.burnTime)} />
      </div>
    </section>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="hud-label">{label}</span>
      <span className="text-sm font-semibold">{value}</span>
    </div>
  )
}
