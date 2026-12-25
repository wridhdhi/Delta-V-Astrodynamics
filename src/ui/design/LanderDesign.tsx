/**
 * Act VII: the Design view of a lander level. The craft's parts with their
 * masses and Δv lines (Stack), its Δv budget, and the planner for the
 * level's one choice. The tanks are loaded by the level; the planner shows
 * the physics of the choice (from the craft's own numbers), not the
 * outcome: that is found by flying it.
 */
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Slider } from '@/components/ui/slider'
import { ASCENT_BURNOUT_M, landerChoiceValue, type LanderSpecData } from '@/game/lander'
import { getLevel } from '@/game/levels'
import { BODIES } from '@/sim/bodies'
import { DEG, G0 } from '@/sim/constants'
import { LANDERS } from '@/sim/lander'
import { ENGINES } from '@/sim/parts'
import { useApp } from '@/store/app'
import { useDesign, useDesignDerived, usePlanChoice } from '@/store/design'
import { fmtBurn, fmtTonnes, formatMET } from '../format'
import { SaveLaunchButtons } from './AutosizeCard'

const kg = (x: number) => `${Math.round(x).toLocaleString('en-US')} kg`
const ms = (x: number) => `${Math.round(x).toLocaleString('en-US')} m/s`

function useLanderLevel(): LanderSpecData | null {
  const levelId = useApp((s) => s.levelId)
  return getLevel(levelId).lander ?? null
}

/** Mass of the aeroshell parts, kg (not on the vehicle spec: the sim carries them in the lander state). */
function shellKg(d: LanderSpecData): { shield: number; backshell: number } {
  const a = LANDERS[d.kind].aeroshell
  return { shield: a?.shieldMass ?? 0, backshell: a?.backshellMass ?? 0 }
}

// ---------------------------------------------------------------------------
// Stack
// ---------------------------------------------------------------------------

export function LanderStack() {
  const d = useDesignDerived()
  const ld = useLanderLevel()
  const plan = usePlanChoice()
  if (!ld) return null
  const spec = LANDERS[ld.kind]
  const desc = d.spec.kick
  const asc = d.spec.sat
  const shell = shellKg(ld)
  const total = d.massKg + shell.shield + shell.backshell
  const thrust = desc && desc.fuelMass > 0 ? desc.thrustVac : (asc?.thrustVac ?? 0)
  return (
    <section className="hud-card absolute right-3 top-16 flex h-[520px] w-80 flex-col gap-2.5 overflow-y-auto p-4" aria-label="Stack">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Stack · {spec.name}</h2>
        <span className="text-xs text-muted">{BODIES[ld.body].name} · loads fixed</span>
      </div>
      <PartRow title={d.spec.payloadName} badge="Crew / payload" mass={d.spec.payloadMass} note={ld.kind === 'heron' ? 'cabin and ascent-stage structure' : ld.kind === 'kite' ? 'lander, radar altimeter' : 'probe, battery, instruments'} />
      {spec.aeroshell && (
        <>
          <PartRow title="Heat shield · 70° sphere-cone" badge="Aeroshell" mass={shell.shield} note={`${spec.aeroshell.diameter} m, nose radius ${spec.aeroshell.noseRadius} m · dropped under the canopy`} />
          <PartRow title={ld.kind === 'lantern' ? 'Back cover' : 'Backshell'} badge="Aeroshell" mass={shell.backshell} note={`carries the canopies · C_d ${spec.aeroshell.backshellCd} on its own`} />
          {spec.canopies.map((c, i) => (
            <PartRow
              key={c.name}
              title={`${c.name} · ${(i === spec.canopies.length - 1 && ld.choice.key === 'chuteM' ? landerChoiceValue(ld, plan) : c.diameter).toFixed(1)} m`}
              badge="Canopy"
              mass={null}
              note={`C_d ${c.cd} · opens under Mach ${c.machMax}, ${c.qMax} Pa`}
            />
          ))}
        </>
      )}
      {desc && desc.fuelMass > 0 && (
        <PartRow
          title={`Descent stage · ${desc.engine.name}`}
          badge={`${(desc.thrustVac / 1000).toFixed(1)} kN`}
          mass={desc.dryMass + desc.fuelMass}
          note={`${kg(desc.fuelMass)} of ${kg(desc.fuelCapacity)} · Isp ${desc.engine.ispVac} s · 10–100% · legs, radar`}
          dv={d.byStage.kick.dv}
        />
      )}
      {asc && asc.fuelMass > 0 && (
        <PartRow
          title={`Ascent stage · ${asc.engine.name}`}
          badge={`${(asc.thrustVac / 1000).toFixed(0)} kN`}
          mass={asc.dryMass + asc.fuelMass}
          note={`${kg(asc.fuelMass)} · Isp ${asc.engine.ispVac} s · on or off`}
          dv={d.byStage.sat.dv}
        />
      )}
      <p className="px-1 text-xs text-muted">Δv = Isp·g₀·ln(m₀/m_f), g₀ = {G0} m/s², each stage with what rides on it.</p>
      <div className="mt-auto grid grid-cols-3 gap-2 border-t border-line pt-2.5">
        <Stat label="Mass" value={fmtTonnes(total)} />
        <Stat label="Thrust" value={thrust > 0 ? `${(thrust / 1000).toFixed(thrust < 10_000 ? 1 : 0)} kN` : 'none'} />
        <Stat label="Burn" value={thrust > 0 ? fmtBurn(d.burnTime) : '—'} />
      </div>
    </section>
  )
}

function PartRow({ title, badge, mass, note, dv }: { title: string; badge: string; mass: number | null; note: string; dv?: number }) {
  return (
    <div className="hud-row flex flex-col gap-1 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-semibold">{title}</span>
        <Badge>{badge}</Badge>
      </div>
      <div className="flex justify-between gap-2 text-xs text-muted">
        <span className="truncate">{note}</span>
      </div>
      <div className="flex justify-between text-xs">
        <span>{mass !== null ? kg(mass) : 'in the backshell mass'}</span>
        {dv !== undefined && <span>Δv {ms(dv)}</span>}
      </div>
    </div>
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

// ---------------------------------------------------------------------------
// Δv budget
// ---------------------------------------------------------------------------

export function LanderBudget() {
  const d = useDesignDerived()
  const ld = useLanderLevel()
  if (!ld) return null
  const desc = d.byStage.kick.dv
  const asc = d.byStage.sat.dv
  const total = desc + asc
  const scale = Math.max(500, Math.ceil((total * 1.1) / 500) * 500)
  const g = BODIES[ld.body].mu / BODIES[ld.body].radius ** 2
  const T = d.spec.kick && d.spec.kick.fuelMass > 0 ? d.spec.kick.thrustVac : (d.spec.sat?.thrustVac ?? 0)
  const shell = shellKg(ld)
  const m0 = d.massKg + shell.shield + shell.backshell
  return (
    <section className="hud-card absolute bottom-3 left-3 flex h-[236px] w-[860px] flex-col gap-4 px-5 py-[18px]" aria-label="Δv budget">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Δv budget · {LANDERS[ld.kind].name}</h2>
        <Badge dot={total > 0 ? 'emerald' : 'blue'}>{total > 0 ? 'Tanks loaded by the level' : 'No engine: the canopy does it all'}</Badge>
      </div>
      <div className="relative h-14" role="img" aria-label={`Total ${Math.round(total)} m/s`}>
        <div className="absolute inset-x-0 top-6 h-px bg-line-strong" />
        {desc > 0 && <div className="absolute top-[21px] h-1.5 bg-ink" style={{ left: 0, width: `calc(${(desc / scale) * 100}% - 2px)` }} />}
        {asc > 0 && <div className="absolute top-[21px] h-1.5 bg-emerald" style={{ left: `${(desc / scale) * 100}%`, width: `calc(${(asc / scale) * 100}% - 2px)` }} />}
        {desc > 0 && <div className="absolute top-[34px] text-xs text-muted">Descent · {ms(desc)}</div>}
        {asc > 0 && (
          <div className="absolute top-[34px] text-xs text-muted" style={{ left: `${(desc / scale) * 100}%` }}>
            Ascent · {ms(asc)}
          </div>
        )}
        <div className="absolute right-0 top-[34px] text-xs text-muted">{scale.toLocaleString('en-US')} m/s</div>
      </div>
      <div className="grid grid-cols-4 gap-5 border-t border-line pt-3.5">
        <Cell label="Total Δv" value={ms(total)} />
        <Cell label={`g on ${BODIES[ld.body].name}`} value={`${g.toFixed(2)} m/s²`} note={`Earth ${G0.toFixed(2)}`} />
        <Cell label="T / W local" value={T > 0 ? (T / (m0 * g)).toFixed(2) : '—'} note={T > 0 ? `full load, ${fmtTonnes(m0)}` : 'no engine'} />
        <Cell label="Hover throttle" value={T > 0 ? `${Math.round(((m0 * g) / T) * 100)}%` : '—'} note={T > 0 ? 'm·g / T, full load: falls as it burns' : ''} />
      </div>
    </section>
  )
}

function Cell({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="hud-label">{label}</span>
      <span className="text-lg font-semibold">{value}</span>
      {note && <span className="text-xs text-muted">{note}</span>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Planner
// ---------------------------------------------------------------------------

export function LanderPlanner({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const ld = useLanderLevel()
  const plan = usePlanChoice()
  const setChoice = useDesign((s) => s.setLanderChoice)
  const d = useDesignDerived()
  if (!ld) return null
  const c = ld.choice
  const x = landerChoiceValue(ld, plan)
  const label = c.key === 'pdiKm' ? 'PDI range' : c.key === 'sepM' ? 'Backshell sep' : c.key === 'chuteM' ? 'Descent canopy' : 'Liftoff'
  const shown = c.key === 'pdiKm' ? `${Math.round(x)} km` : c.key === 'sepM' ? (x > 0 ? `${Math.round(x).toLocaleString('en-US')} m` : 'never') : c.key === 'chuteM' ? `${x.toFixed(1)} m` : `T+${formatMET(x)}`
  return (
    <section className="hud-card absolute bottom-3 right-3 flex w-[512px] flex-col gap-3 p-4" aria-label="Lander planner">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{c.key === 'liftoffS' ? 'Ascent planner' : 'Descent planner'}</h2>
          <Badge dot="blue">{BODIES[ld.body].name}</Badge>
        </div>
        <div className="flex items-center gap-3">
          <span className="w-[150px] shrink-0 whitespace-nowrap text-sm">
            {label} · {shown}
          </span>
          <Slider aria-label={label} value={[x]} min={c.min} max={c.max} step={c.step} tone="ink" onValueChange={([v]) => setChoice(levelId, { [c.key]: v ?? c.default })} />
        </div>
        <Facts ld={ld} x={x} massKg={d.massKg} thrust={d.spec.kick && d.spec.kick.fuelMass > 0 ? d.spec.kick.thrustVac : (d.spec.sat?.thrustVac ?? 0)} />
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

/** The physics of the choice from the craft's own numbers (formulas, not the flight's outcome). */
function Facts({ ld, x, massKg, thrust }: { ld: LanderSpecData; x: number; massKg: number; thrust: number }) {
  const b = BODIES[ld.body]
  const g = b.mu / b.radius ** 2
  const rows: [string, ReactNode][] = []
  const s = ld.start
  if (s.type === 'orbit') {
    const rp = b.radius + s.periKm * 1000
    const ra = b.radius + s.apoKm * 1000
    const vp = Math.sqrt(b.mu * (2 / rp - 2 / (rp + ra)))
    const a = thrust / massKg
    rows.push(['Speed at perilune', `vₚ = √(μ(2/rₚ − 2/(rₚ+rₐ))) = ${ms(vp)}`])
    rows.push(['Mean braking needed', `v²/2s = ${(vp * vp / (2 * x * 1000)).toFixed(2)} m/s² over ${Math.round(x)} km`])
    rows.push(['Full thrust at PDI', `T/m = ${a.toFixed(2)} m/s² (rises as propellant burns)`])
    rows.push(['Gravity to fight', `g = ${g.toFixed(2)} m/s²: each second aloft costs ${g.toFixed(2)} m/s`])
  } else if (s.type === 'entry') {
    const air = b.atmosphere!
    const spec = LANDERS[ld.kind]
    rows.push(['Entry', `${s.altitudeKm} km, ${ms(s.speedMs)}, γ ${s.gammaDeg}°`])
    // Scale height near the ground, from the body's own density model (first 10 km).
    const H = 10 / Math.log(air.rho0 / air.density(10_000))
    rows.push(['Air at the ground', `ρ₀ = ${air.rho0} kg/m³ · H ≈ ${H.toFixed(1)} km · g = ${g.toFixed(2)} m/s²`])
    if (ld.choice.key === 'sepM') {
      const desc = spec.descent!
      const mLander = massKg
      const aNet = thrust / mLander - g
      rows.push(['Lander out of the shell', `${fmtTonnes(mLander)} · T/m − g = ${aNet.toFixed(2)} m/s²`])
      rows.push(['Stopping height from v', `h = v² / 2(T/m − g) = v² / ${(2 * aNet).toFixed(1)} m`])
      rows.push(['Propellant', `${kg(desc.capacity * ld.descentFill)} · hover burns m·g/(Isp·g₀) = ${((mLander * g) / (ENGINES[desc.engine].ispVac * G0)).toFixed(2)} kg/s`])
    } else {
      const c = spec.canopies[spec.canopies.length - 1]!
      const m = massKg
      const cdA = c.cd * Math.PI * x * x / 4 + spec.bodyCdA
      const v0 = Math.sqrt((2 * m * g) / (air.rho0 * cdA))
      rows.push(['Probe under the canopy', `${kg(m)} · C_dA = ${cdA.toFixed(1)} m²`])
      rows.push(['Terminal speed at the ground', `v = √(2mg / ρ₀C_dA) = ${v0.toFixed(1)} m/s`])
      rows.push(['Battery', `${ld.batteryMin ?? 0} min from entry; the descent canopy opens ${Math.round((ld.swapAfterS ?? 0) / 60)} min after the main`])
    }
  } else if (ld.target) {
    const t = ld.target
    const r = b.radius + t.altitudeKm * 1000
    const n = Math.sqrt(b.mu / r ** 3)
    const rate = n - b.rotationRate
    const lead = ((((t.leadDeg + (rate * x) / DEG) % 360) + 540) % 360) - 180
    rows.push([`${t.name} at liftoff`, `${Math.abs(lead).toFixed(1)}° ${lead >= 0 ? 'ahead of' : 'behind'} the site`])
    rows.push(['It gains on the site', `n − ω = ${(rate / DEG * 60).toFixed(2)}°/min · overhead every ${Math.round((2 * Math.PI) / rate / 60)} min`])
    rows.push(['Ascent', `T/W = ${(thrust / (massKg * g)).toFixed(2)} on ${b.name} · fixed thrust, to ${ASCENT_BURNOUT_M / 1000} × ${t.altitudeKm} km`])
  }
  return (
    <div className="grid grid-cols-[150px_1fr] gap-x-3 gap-y-1.5 border-t border-line pt-2.5 text-xs">
      {rows.map(([k, v]) => (
        <span key={k} className="contents">
          <span className="text-muted">{k}</span>
          <span className="tabular-nums">{v}</span>
        </span>
      ))}
    </div>
  )
}
