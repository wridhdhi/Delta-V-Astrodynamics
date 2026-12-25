import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { getLevel } from '@/game/levels'
import { argpRateDegYr, decayNumbers, nodeRateDegDay, realOrbitPlan, type DecayNumbers } from '@/game/realOrbits'
import { DEG } from '@/sim/constants'
import { DRAG_SAIL, SUN_SYNC_RATE } from '@/sim/perturbations'
import { PAYLOADS } from '@/sim/parts'
import { useApp } from '@/store/app'
import { useDesign, usePlanChoice } from '@/store/design'
import { SaveLaunchButtons } from './AutosizeCard'

const SUN_DEG_DAY = (SUN_SYNC_RATE / DEG) * 86_400

/**
 * Act VIII planners. Every number is the averaged-orbit model the flight
 * judges on (sim/meanElements.ts, perturbations.ts): J₂ secular rates on the
 * mean elements the planned burns leave; orbitLifetime for the decay.
 */
export function RealOrbitPlanner({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const kind = level.realOrbit?.kind
  return (
    <section className="hud-card absolute bottom-3 right-3 flex w-[512px] flex-col gap-3 p-4" aria-label="Orbit planner">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5">
        {kind === 'sunsync' ? <SunSync /> : kind === 'molniya' ? <Molniya /> : kind === 'decay' ? <Decay /> : null}
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

function Header({ title, ok, status }: { title: string; ok: boolean; status: string }) {
  return (
    <div className="flex items-center justify-between">
      <h2 className="text-base font-semibold">{title}</h2>
      <Badge dot={ok ? 'emerald' : 'red'}>{status}</Badge>
    </div>
  )
}

function Pair({ label, value }: { label: ReactNode; value: string }) {
  return (
    <>
      <span className="text-muted">{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </>
  )
}

/** An inclination slider: drafts while dragging, commits on release. */
function IncSlider({ value, min, max, onCommit, right }: { value: number; min: number; max: number; onCommit: (x: number) => void; right: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-3">
        <span className="w-[132px] shrink-0 text-sm tabular-nums">i = {draft.toFixed(2)}°</span>
        <Slider aria-label="Inclination" value={[draft]} min={min} max={max} step={0.01} tone="ink" onValueChange={([x]) => x !== undefined && setDraft(x)} onValueCommit={([x]) => x !== undefined && onCommit(x)} />
        <span className="w-[104px] shrink-0 text-right text-xs text-muted">{right}</span>
      </div>
      <div className="flex justify-end gap-1">
        {[-0.1, -0.01, 0.01, 0.1].map((d) => (
          <Button key={d} size="sm" className="h-6 px-2 text-xs" onClick={() => onCommit(Math.max(min, Math.min(max, Math.round((value + d) * 100) / 100)))}>
            {d > 0 ? '+' : '−'}
            {Math.abs(d)}°
          </Button>
        ))}
      </div>
    </div>
  )
}

function SunSync() {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const plan = usePlanChoice()
  const setChoice = useDesign((s) => s.setRealChoice)
  const spec = level.realOrbit!.inclination!
  const inc = plan.realIncDeg ?? spec.defaultDeg
  const n = useMemo(() => realOrbitPlan(level, { realIncDeg: inc }), [level, inc])
  const g = level.goal
  if (g.type !== 'sunsync' || !n) return null
  const rate = n.raanRateDegDay
  const ok = Math.abs(rate - SUN_DEG_DAY) <= g.nodeRateTolDegDay
  return (
    <>
      <Header title="Sun-sync planner" ok={ok} status={ok ? 'Node turns with the Sun' : rate < SUN_DEG_DAY ? 'Node lags the Sun' : 'Node runs ahead'} />
      <IncSlider value={inc} min={spec.minDeg} max={spec.maxDeg} onCommit={(x) => setChoice(levelId, { realIncDeg: x })} right={`from ${n.startIncDeg.toFixed(2)}°`} />
      <div className="grid grid-cols-[1fr_140px] gap-x-3 gap-y-0.5 text-sm">
        <Pair label="Node rate Ω̇ = −(3/2) n J₂ (R/p)² cos i" value={`${rate.toFixed(4)}°/day`} />
        <Pair label="The Sun along the ecliptic" value={`${SUN_DEG_DAY.toFixed(4)}°/day`} />
        <Pair label="Local time of the node drifts" value={`${n.ltanDriftMinYr >= 0 ? '+' : '−'}${Math.abs(n.ltanDriftMinYr).toFixed(1)} min/yr`} />
        <Pair label="Turn at the descending node, 2v sin(Δi/2)" value={`${n.ideal.toFixed(1)} m/s`} />
        <Pair label="Start: node rate at 97.00°" value={`${nodeRateDegDay(level.start!.altitudeKm * 1000, n.startIncDeg).toFixed(4)}°/day`} />
      </div>
      <p className="text-xs text-muted">
        Goal: the node within ±{g.nodeRateTolDegDay}°/day of the Sun over {g.watchDays} days, mean {g.altitudeKm} ± {g.altitudeToleranceKm} km. The burn turns the plane only: the mean orbit keeps its size.
      </p>
    </>
  )
}

function Molniya() {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const plan = usePlanChoice()
  const setChoice = useDesign((s) => s.setRealChoice)
  const spec = level.realOrbit!.inclination!
  const inc = plan.realIncDeg ?? spec.defaultDeg
  const n = useMemo(() => realOrbitPlan(level, { realIncDeg: inc }), [level, inc])
  const g = level.goal
  if (g.type !== 'frozen' || !n || !n.mean) return null
  const m = n.mean
  const drift = argpRateDegYr(m.a, m.e, m.inc / DEG)
  const ok = Math.abs(drift) <= g.driftMaxDegYr
  const years = g.watchYears
  // Apogee latitude over the watch: asin(sin i · sin(ω + 180°)), ω = 270° + ω̇ t.
  const pts = Array.from({ length: 51 }, (_, k) => {
    const t = (k / 50) * years
    const w = (g.argpDeg + drift * t) * DEG
    return [t, Math.asin(Math.sin(m.inc) * Math.sin(w + Math.PI)) / DEG] as const
  })
  const W = 440, H = 90
  const x = (t: number) => (t / years) * W
  const y = (lat: number) => H - ((lat - 30) / 40) * H
  return (
    <>
      <Header title="Molniya planner" ok={ok} status={ok ? 'Perigee stands still' : `ω drifts ${drift.toFixed(2)}°/yr`} />
      <IncSlider value={inc} min={spec.minDeg} max={spec.maxDeg} onCommit={(xx) => setChoice(levelId, { realIncDeg: xx })} right={`from ${n.startIncDeg.toFixed(2)}°`} />
      <div className="grid grid-cols-[1fr_140px] gap-x-3 gap-y-0.5 text-sm">
        <Pair label="Perigee rate ω̇ ∝ 5 cos² i − 1" value={`${drift >= 0 ? '+' : '−'}${Math.abs(drift).toFixed(3)}°/yr`} />
        <Pair label="Plane change at the node" value={`${n.dv[0]!.toFixed(0)} m/s`} />
        <Pair label="Apogee raise at u = 270°" value={`${n.dv[1]!.toFixed(0)} m/s`} />
        <Pair label="Mean a · e after the raise" value={`${(m.a / 1000).toFixed(0)} km · ${m.e.toFixed(3)}`} />
        <Pair label="Osculating a at the cut − mean a" value={`${(n.aOffset / 1000).toFixed(0)} km`} />
      </div>
      <svg width={W} height={H + 14} className="self-center" aria-label="Apogee latitude over five years">
        <line x1={0} x2={W} y1={y(63.4)} y2={y(63.4)} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="3 3" />
        <polyline fill="none" stroke="currentColor" strokeWidth={1.5} points={pts.map(([t, lat]) => `${x(t)},${y(lat)}`).join(' ')} />
        <text x={2} y={y(63.4) - 3} fontSize={10} fill="currentColor" opacity={0.6}>apogee latitude, 30–70° N · {years} years</text>
      </svg>
    </>
  )
}

function Decay() {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const plan = usePlanChoice()
  const setChoice = useDesign((s) => s.setRealChoice)
  const sail = useDesign((s) => s.config.sail === true)
  const setSail = useDesign((s) => s.setSail)
  const d = useMemo(() => decayNumbers(level, sail), [level, sail])
  const other = useMemo(() => decayNumbers(level, !sail), [level, sail])
  const g = level.goal
  const c = level.realOrbit!.decay!.ceiling
  const answer = plan.ceilingKm ?? c.defaultKm
  const [draft, setDraft] = useState(answer)
  useEffect(() => setDraft(answer), [answer])
  if (g.type !== 'decay' || !d || !other) return null
  const ok = d.years <= g.withinYears
  return (
    <>
      <Header title="Decay planner" ok={ok} status={ok ? `Down in ${d.years.toFixed(1)} yr` : `${Number.isFinite(d.years) ? d.years.toFixed(0) : '> 300'} yr: over ${g.withinYears}`} />
      <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2">
        <div className="flex flex-col">
          <span className="text-sm font-semibold">Drag sail · {DRAG_SAIL.area} m²</span>
          <span className="text-xs text-muted">+{DRAG_SAIL.mass} kg on {PAYLOADS.kite7.name} ({PAYLOADS.kite7.mass} kg) · deploys at the start</span>
        </div>
        <Button size="sm" variant={sail ? 'primary' : 'default'} aria-pressed={sail} onClick={() => setSail(!sail)}>
          {sail ? 'Fitted' : 'Fit sail'}
        </Button>
      </div>
      <div className="grid grid-cols-[1fr_140px] gap-x-3 gap-y-0.5 text-sm">
        <Pair label="B = C_d A / m" value={`${d.ballistic.toFixed(4)} m²/kg`} />
        <Pair label="Lifetime from the cycle's minimum" value={life(d.years)} />
        <Pair label="From its maximum" value={life(d.otherYears)} />
        <Pair label={sail ? 'Without the sail' : 'With the sail'} value={life(other.years)} />
      </div>
      <DecayPlot d={d} limit={g.withinYears} />
      <div className="flex items-center gap-3">
        <span className="w-[200px] shrink-0 text-sm tabular-nums">25-year ceiling: {Math.round(draft)} km</span>
        <Slider aria-label="25-year ceiling answer" value={[draft]} min={c.minKm} max={c.maxKm} step={5} tone="ink" onValueChange={([x]) => x !== undefined && setDraft(x)} onValueCommit={([x]) => x !== undefined && setChoice(levelId, { ceilingKm: x })} />
      </div>
      <p className="text-xs text-muted">Your answer for ★★★: with the sail, the highest circular orbit that still re-enters within 25 years (within 25 km).</p>
    </>
  )
}

const life = (y: number) => (Number.isFinite(y) ? `${y.toFixed(1)} yr` : '> 300 yr')

/** Mean perigee and apogee over the decay, from orbitLifetime's yearly samples; the 25-year line. */
function DecayPlot({ d, limit }: { d: DecayNumbers; limit: number }) {
  const W = 440, H = 90
  const span = Math.max(30, Math.min(200, Number.isFinite(d.years) ? d.years * 1.1 : 200))
  const x = (t: number) => (Math.min(t, span) / span) * W
  const y = (h: number) => H - ((h - 140e3) / (800e3 - 140e3)) * H
  // Yearly samples, then the re-entry itself (the lifetime, at the bottom of the plot).
  const pts: [number, number][] = d.samples.filter(([t]) => t <= span).map(([t, pe]) => [t, pe])
  if (Number.isFinite(d.years) && d.years <= span) pts.push([d.years, 140e3])
  return (
    <svg width={W} height={H + 14} className="self-center" aria-label="Decay over the years">
      <line x1={x(limit)} x2={x(limit)} y1={0} y2={H} stroke="currentColor" strokeOpacity={0.35} strokeDasharray="3 3" />
      <text x={x(limit) + 3} y={10} fontSize={10} fill="currentColor" opacity={0.6}>
        {limit} yr
      </text>
      <polyline fill="none" stroke="currentColor" strokeWidth={1.5} points={pts.map(([t, pe]) => `${x(t)},${y(pe)}`).join(' ')} />
      <text x={2} y={H + 12} fontSize={10} fill="currentColor" opacity={0.6}>
        mean perigee, 140–800 km · 0–{Math.round(span)} years
      </text>
    </svg>
  )
}

/** 8.3 Stack card: Kite-7 alone (its launcher long gone) and the drag sail row. */
export function KiteStack() {
  const sail = useDesign((s) => s.config.sail === true)
  const setSail = useDesign((s) => s.setSail)
  const levelId = useApp((s) => s.levelId)
  const d = decayNumbers(getLevel(levelId), sail)
  return (
    <section className="hud-card absolute right-3 top-16 flex w-80 flex-col gap-2.5 p-4" aria-label="Stack">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Stack</h2>
        <span className="text-xs text-muted">In orbit · {PAYLOADS.kite7.name} alone</span>
      </div>
      <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2.5">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold">Payload · {PAYLOADS.kite7.name}</span>
          <span className="text-xs text-muted">{PAYLOADS.kite7.mass} kg · 1 m² · no propulsion</span>
        </div>
        <Badge>Δv 0</Badge>
      </div>
      <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2.5">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold">Drag sail</span>
          <span className="text-xs text-muted">
            {DRAG_SAIL.area} m² · {DRAG_SAIL.mass} kg · B {d ? d.ballistic.toFixed(4) : '—'} m²/kg
          </span>
        </div>
        <Button size="sm" variant={sail ? 'primary' : 'default'} aria-pressed={sail} onClick={() => setSail(!sail)}>
          {sail ? 'Fitted' : 'Fit'}
        </Button>
      </div>
    </section>
  )
}
