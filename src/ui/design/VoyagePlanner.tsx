import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Slider } from '@/components/ui/slider'
import { getLevel } from '@/game/levels'
import { captureDvAt, choiceOf, DAY_S, perihelionBefore, porkchop, voyageSetup, type Porkchop, type VoyageChoice, type VoyageSetup, type VoyageSpec } from '@/game/voyage'
import { BODIES, epochSeconds } from '@/sim/bodies'
import { turnAngle } from '@/sim/conics'
import { DEG } from '@/sim/constants'
import { useApp } from '@/store/app'
import { useDesign, useDesignDerived, usePlanChoice } from '@/store/design'
import { hopBestOnDay, hopDepartureDv, hopNumbers } from '@/game/otherSuns'
import { fmtKms, fmtSpan } from '../format'
import { SaveLaunchButtons } from './AutosizeCard'

const kms = (ms: number | null) => (ms === null || !Number.isFinite(ms) ? '—' : `${fmtKms(ms, 3)} km/s`)
const c3Text = (x: number | null) => (x === null || !Number.isFinite(x) ? '—' : `${(x / 1e6).toFixed(2)} km²/s²`)
const dateOf = (epoch: string, days: number) => new Date((epochSeconds(epoch) + days * DAY_S + 946_728_000) * 1000).toISOString().slice(0, 10)

/**
 * Act VI planner: the one choice each voyage leaves to the player, and what
 * the planner (on the flight's own patched-conic model) makes of it.
 * 6.1 the TLI Δv; 6.2 a porkchop cell; 6.3 the flyby periapsis; 6.4 the
 * capture periapsis. The numbers re-solve when the slider is let go.
 */
export function VoyagePlanner({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const v = level.voyage!
  const plan = usePlanChoice()
  const set = useDesign((s) => s.setVoyageChoice)
  const d = useDesignDerived()
  const choice = choiceOf(v, plan)
  const key = JSON.stringify(choice)
  const setup = useMemo(() => voyageSetup(levelId, v, JSON.parse(key) as VoyageChoice), [levelId, v, key])
  const n = setup.numbers
  const have = d.total
  const loss = d.need?.losses ?? 0
  const fits = have >= n.ideal + loss
  const commit = (patch: VoyageChoice) => set(levelId, patch)

  return (
    <section className="hud-card absolute bottom-3 right-3 flex h-[300px] w-[512px] flex-col gap-3 p-4" aria-label="Voyage planner">
      <div className="flex min-h-0 flex-1 flex-col gap-2 rounded-xl border border-line p-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{v.kind === 'hop' ? `Porkchop · ${BODIES[v.from!].name} → ${BODIES[v.target].name}` : TITLE[v.kind]}</h2>
          <Badge dot={fits ? 'emerald' : 'red'}>
            Plan {kms(n.ideal)} · on board {kms(have)}
          </Badge>
        </div>
        {v.kind === 'lunar' ? (
          <Lunar v={v} choice={choice} setup={setup} commit={commit} />
        ) : v.kind === 'mars' ? (
          <Mars v={v} choice={choice} setup={setup} commit={commit} />
        ) : v.kind === 'hop' ? (
          <Hop v={v} choice={choice} setup={setup} commit={commit} />
        ) : v.kind === 'flyby' ? (
          <Flyby v={v} choice={choice} setup={setup} commit={commit} />
        ) : (
          <Capture v={v} choice={choice} setup={setup} commit={commit} />
        )}
        <p className="mt-auto truncate border-t border-line pt-2 text-xs text-muted" title="Each burn as planned; corrections are measured in flight">
          {n.burns.map((b) => `${b.label} ${b.dv > 0 ? kms(b.dv) : 'in flight'}`).join(' · ')}
        </p>
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

const TITLE: Record<VoyageSpec['kind'], string> = {
  lunar: 'Trans-lunar injection',
  mars: 'Porkchop · Earth → Mars',
  flyby: 'Venus flyby',
  capture: 'Capture at Jupiter',
  hop: 'Porkchop',
}

interface PartProps {
  v: VoyageSpec
  choice: VoyageChoice
  setup: VoyageSetup
  commit: (patch: VoyageChoice) => void
}

/** A slider that shows its value while dragged and commits on release (each commit re-solves the plan). */
function useDraft(value: number) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return [draft, setDraft] as const
}

function SliderRow({ label, value, min, max, step, aria, right, onDraft, onCommit }: { label: string; value: number; min: number; max: number; step: number; aria: string; right: string; onDraft: (x: number) => void; onCommit: (x: number) => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-[128px] shrink-0 text-sm">{label}</span>
      <Slider aria-label={aria} value={[value]} min={min} max={max} step={step} tone="ink" onValueChange={([x]) => x !== undefined && onDraft(x)} onValueCommit={([x]) => x !== undefined && onCommit(x)} />
      <span className="w-[104px] shrink-0 text-right text-xs text-muted">{right}</span>
    </div>
  )
}

function Pair({ label, value, muted }: { label: ReactNode; value: string; muted?: boolean }) {
  return (
    <>
      <span className={muted ? 'text-muted' : undefined}>{label}</span>
      <span className={muted ? 'text-right text-xs text-muted' : 'text-right'}>{value}</span>
    </>
  )
}

function Lunar({ v, choice, setup, commit }: PartProps) {
  const t = v.tli!
  const [draft, setDraft] = useDraft(choice.tliDv ?? t.defaultMs)
  const n = setup.numbers
  return (
    <>
      <SliderRow label={`TLI ${Math.round(draft).toLocaleString('en-US')} m/s`} aria="TLI delta-v" value={draft} min={t.minMs} max={t.maxMs} step={5} right={`from ${v.parkingKm} km`} onDraft={setDraft} onCommit={(x) => commit({ tliDv: x })} />
      <div className="grid grid-cols-[1fr_96px] gap-x-3 gap-y-0.5 text-sm">
        <Pair label="Moon's SOI reached" value={n.soiMet !== null ? fmtSpan(n.soiMet) : 'missed'} />
        <Pair label="v∞ at the Moon" value={kms(n.vInf)} />
        <Pair label={`LOI to ${v.periapsisKm} km circular`} value={kms(n.burns.find((b) => b.label === 'LOI')?.dv ?? null)} />
      </div>
      <p className="text-xs text-muted">More TLI arrives sooner but faster: more for LOI to brake.</p>
    </>
  )
}

function Mars({ v, choice, setup, commit }: PartProps) {
  const p = v.porkchop!
  const chart = useMemo(() => porkchop(v), [v])
  const n = setup.numbers
  const day = choice.departDay ?? p.defaultDepartDay
  const tof = choice.tofDays ?? p.defaultTofDays
  return (
    <>
      <PorkchopGrid chart={chart} spec={v} day={day} tof={tof} onPick={(departDay, tofDays) => commit({ departDay, tofDays })} />
      <div className="grid grid-cols-[1fr_96px] gap-x-3 gap-y-0.5 text-sm">
        <Pair label={`Yours (blue): leave ${dateOf(v.epoch, day)} · ${tof} days · v∞ at Mars ${kms(n.vInf)}`} value={c3Text(n.c3)} />
        <Pair label={`Least C3 (green): leave ${dateOf(v.epoch, chart.min.departDay)} · ${chart.min.tofDays} days`} value={c3Text(chart.min.c3)} />
      </div>
    </>
  )
}

/** Act XII hops: the porkchop again, with the synodic period that spaces its valleys and the wait to the next one. */
function Hop({ v, choice, setup, commit }: PartProps) {
  const p = v.porkchop!
  const chart = useMemo(() => porkchop(v), [v])
  const h = useMemo(() => hopNumbers(v), [v])
  const n = setup.numbers
  const day = choice.departDay ?? p.defaultDepartDay
  const tof = choice.tofDays ?? p.defaultTofDays
  const dv = hopDepartureDv(v, day, tof)
  const now = useMemo(() => hopBestOnDay(v, 0), [v])
  const to = BODIES[v.target].name
  const d = (s: number) => (s / DAY_S).toFixed(2)
  // Phase angles shown signed: the target ahead (+) or behind (−) the start planet.
  const deg = (rad: number) => { const x = ((rad * 180) / Math.PI + 540) % 360 - 180; return `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(0)}°` }
  return (
    <>
      <PorkchopGrid chart={chart} spec={v} day={day} tof={tof} onPick={(departDay, tofDays) => commit({ departDay, tofDays })} />
      <div className="grid grid-cols-[1fr_96px] gap-x-3 gap-y-0.5 text-sm">
        <Pair label={`Yours (blue): leave day ${day} · ${tof.toFixed(1)} d · C3 ${c3Text(n.c3)}`} value={kms(dv)} />
        <Pair label={`Least (green): day ${chart.min.departDay} · ${chart.min.tofDays.toFixed(1)} d · C3 ${c3Text(chart.min.c3)}`} value={kms(h.departureMin)} />
        <Pair label={`Burn now (day 0): the cheapest arc, ${now.tofDays.toFixed(1)} d`} value={kms(now.dv)} />
        <Pair label={`Windows every S = 1/|1/${d(h.periodFrom)} − 1/${d(h.periodTo)}| =`} value={`${d(h.synodic)} days`} />
        <Pair label={`Phase of ${to}: day 0 ${deg(h.phaseAtEpoch)}, Hohmann ${deg(h.phaseNeed)}`} value={`wait ${d(h.waitFromEpoch)} d`} muted />
      </div>
    </>
  )
}

const GRID_W = 464
const GRID_H = 56

/** The porkchop: C3 over departure day (across) and time of flight (up), darker for less. Click a cell to fly it. */
function PorkchopGrid({ chart, spec, day, tof, onPick }: { chart: Porkchop; spec: VoyageSpec; day: number; tof: number; onPick: (day: number, tof: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const p = spec.porkchop!
  const nx = chart.departDays.length, ny = chart.tofDays.length
  useEffect(() => {
    const cv = ref.current
    const ctx = cv?.getContext('2d')
    if (!cv || !ctx) return
    const lo = Math.log(chart.min.c3)
    const hi = lo + Math.log(8)
    const w = GRID_W / nx, h = GRID_H / ny
    ctx.clearRect(0, 0, GRID_W, GRID_H)
    for (const c of chart.cells) {
      const i = chart.departDays.indexOf(c.departDay), j = chart.tofDays.indexOf(c.tofDays)
      if (i < 0 || j < 0) continue
      const k = Number.isFinite(c.c3) && c.c3 > 0 ? Math.min(1, Math.max(0, (Math.log(c.c3) - lo) / (hi - lo))) : 1
      const g = Math.round(40 + 200 * k)
      ctx.fillStyle = `rgb(${g},${g},${Math.min(255, g + 12)})`
      ctx.fillRect(i * w, GRID_H - (j + 1) * h, Math.ceil(w), Math.ceil(h))
    }
    const mark = (d: number, t: number, color: string) => {
      const i = Math.round(d / p.departStepDays), j = Math.round((t - p.tofMinDays) / p.tofStepDays)
      ctx.strokeStyle = color
      ctx.lineWidth = 2
      ctx.strokeRect(i * w - 1, GRID_H - (j + 1) * h - 1, w + 2, h + 2)
    }
    mark(chart.min.departDay, chart.min.tofDays, '#10b981')
    mark(day, tof, '#2563eb')
  }, [chart, nx, ny, day, tof, p])
  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const i = Math.min(nx - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * nx)))
    const j = Math.min(ny - 1, Math.max(0, Math.floor(((r.bottom - e.clientY) / r.height) * ny)))
    onPick(chart.departDays[i]!, chart.tofDays[j]!)
  }
  return (
    <div className="flex flex-col gap-1">
      <canvas ref={ref} width={GRID_W} height={GRID_H} className="w-full cursor-crosshair rounded-md border border-line" onClick={pick} role="img" aria-label="Porkchop plot of departure C3" title={`Departure C3: leave ${dateOf(spec.epoch, 0)} → ${dateOf(spec.epoch, p.departDays)} (across), flight ${p.tofMinDays}–${p.tofMaxDays} days (up). Darker: less C3. Click a cell.`} />
    </div>
  )
}

function Flyby({ v, choice, setup, commit }: PartProps) {
  const f = v.flyby!
  const [draft, setDraft] = useDraft(choice.flybyKm ?? f.defaultKm)
  const n = setup.numbers
  const B = BODIES[v.target]
  // While dragging: the turn by the formula on the planned v∞ (the full plan re-solves on release).
  const delta = n.vInf !== null ? turnAngle(B.radius + draft * 1000, n.vInf, B.mu) : null
  return (
    <>
      <SliderRow label={`Periapsis ${Math.round(draft).toLocaleString('en-US')} km`} aria="Flyby periapsis" value={draft} min={f.minKm} max={f.maxKm} step={50} right={`floor ${f.minKm} km`} onDraft={setDraft} onCommit={(x) => commit({ flybyKm: x })} />
      <div className="grid grid-cols-[1fr_96px] gap-x-3 gap-y-0.5 text-sm">
        <Pair label="v∞ at Venus (in = out)" value={kms(n.vInf)} />
        <Pair label="Turn δ = 2 asin(1 / (1 + rₚv∞²/μ))" value={delta !== null ? `${(delta / DEG).toFixed(1)}°` : '—'} />
        <Pair label={`Perihelion: before ${perihelionBefore(setup).toFixed(3)} AU · after`} value={n.perihelionAu !== null ? `${n.perihelionAu.toFixed(3)} AU` : '—'} />
      </div>
    </>
  )
}

function Capture({ v, choice, setup, commit }: PartProps) {
  const c = v.capture!
  const [draft, setDraft] = useDraft(choice.captureRadii ?? c.defaultRadii)
  const n = setup.numbers
  const curve = useMemo(() => {
    const pts: { x: number; dv: number }[] = []
    for (let x = c.minRadii; x <= c.maxRadii + 1e-9; x += 0.5) pts.push({ x, dv: captureDvAt(v, x) })
    return pts
  }, [v, c.minRadii, c.maxRadii])
  const max = Math.max(...curve.map((p) => p.dv))
  const W = 464, H = 40
  const px = (x: number) => ((x - c.minRadii) / (c.maxRadii - c.minRadii)) * W
  const py = (dv: number) => H - 4 - (dv / max) * (H - 8)
  const now = captureDvAt(v, draft)
  return (
    <>
      <SliderRow label={`Periapsis ${draft.toFixed(1)} R_J`} aria="Capture periapsis" value={draft} min={c.minRadii} max={c.maxRadii} step={0.5} right={`${Math.round((draft * BODIES[v.target].radius) / 1000).toLocaleString('en-US')} km`} onDraft={setDraft} onCommit={(x) => commit({ captureRadii: x })} />
      <svg viewBox={`0 0 ${W} ${H}`} className="h-10 w-full" role="img" aria-label="Capture delta-v against periapsis">
        <polyline fill="none" stroke="currentColor" strokeWidth={1.5} points={curve.map((p) => `${px(p.x).toFixed(1)},${py(p.dv).toFixed(1)}`).join(' ')} />
        <circle cx={px(draft)} cy={py(now)} r={4} fill="#2563eb" />
        <text x={4} y={12} fontSize={10} fill="currentColor">
          {`Δv ${fmtKms(max, 2)} km/s at ${c.maxRadii} R_J`}
        </text>
      </svg>
      <div className="grid grid-cols-[1fr_96px] gap-x-3 gap-y-0.5 text-sm">
        <Pair label="v∞ on arrival (Hohmann)" value={kms(n.vInf)} />
        <Pair label={`Capture to ${c.apoapsisRadii} R_J apoapsis, here (Oberth: a burn adds v·Δv)`} value={kms(now)} />
      </div>
    </>
  )
}
