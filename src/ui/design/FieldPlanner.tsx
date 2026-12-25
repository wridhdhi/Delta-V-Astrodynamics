import { useEffect, useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { fieldPreview, type FieldChoice, type FieldPreview } from '@/game/fieldFlight'
import { tourKnob, tourPreview } from '@/game/grandTour'
import { getLevel, levelConfig, type LevelMeta } from '@/game/levels'
import { hopTargetOf, hopTofOf } from '@/game/binaryHop'
import { captureAbOf, targetAbOf, tofDaysOf } from '@/game/nbodyLevel'
import { captureArc, WSB_ARCS } from '@/game/threeBody'
import { useApp } from '@/store/app'
import { useDesign, useDesignDerived, usePlanChoice } from '@/store/design'
import { fmtKms } from '../format'
import { SaveLaunchButtons } from './AutosizeCard'

const kms = (ms: number | null) => (ms === null || !Number.isFinite(ms) ? '—' : `${fmtKms(ms, 3)} km/s`)

/**
 * Acts IX–X planner: the one choice each level leaves to the player, solved
 * on the flight's own model (the CR3BP, the Sun-perturbed bicircular model,
 * or the n-body field). 9.1 the TLI Δv; 9.2 the trim interval; 9.3 the
 * route and launch day; 10.2 the capture radius; 10.3 the target orbit and
 * time of flight; 12.4 the target planet and time of flight. The plot
 * redraws when a slider is let go.
 */
export function FieldPlanner({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const plan = usePlanChoice()
  const set = useDesign((s) => s.setVoyageChoice)
  const d = useDesignDerived()
  const config = useDesign((s) => s.config)
  const choice: FieldChoice = { tliMs: plan.tliMs, trimDays: plan.trimDays, route: plan.route, arc: plan.arc, captureAb: plan.captureAb, targetAb: plan.targetAb, tofDays: plan.tofDays, hopTarget: plan.hopTarget, tour: plan.tour }
  const key = JSON.stringify(choice)
  // Act XIII: the plan depends on the build (the smallsats aboard, the delivery).
  const preview = useMemo(() => (level.tour ? tourPreview(level, JSON.parse(key) as FieldChoice, levelConfig(config, level)) : fieldPreview(level, JSON.parse(key) as FieldChoice)), [level, key, config])
  const commit = (patch: FieldChoice) => set(levelId, patch)
  const need = preview?.needMs ?? d.need?.total ?? 0
  const fits = d.total >= need
  if (!preview) return null
  const fusion = level.nbody?.departure?.engineId === 'fusion'

  return (
    <section className="hud-card absolute bottom-3 right-3 flex h-[300px] w-[560px] flex-col gap-2 p-3" aria-label="Flight planner">
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden rounded-xl border border-line px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="truncate text-base font-semibold">{preview.title}</h2>
          <Badge dot={fits && preview.ok ? 'emerald' : 'red'}>
            {need > 0 ? `Plan ${kms(need)} · on board ${kms(d.total)}` : preview.ok ? 'Plan holds' : 'Plan fails'}
          </Badge>
        </div>
        <Controls level={level} choice={choice} commit={commit} />
        <div className="flex min-h-0 flex-1 gap-3">
          <Plot preview={preview} />
          <div className="grid min-w-0 flex-1 auto-rows-min grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 overflow-hidden text-xs">
            {preview.rows.map((r) => (
              <Row key={r.label} label={r.label} value={r.value} ok={r.ok} />
            ))}
          </div>
        </div>
        <p className="line-clamp-2 border-t border-line pt-1 text-xs text-muted" title={preview.note}>
          {fusion && <span className="mr-1 font-semibold text-red-600">Fiction:</span>}
          {preview.note}
        </p>
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

function Row({ label, value, ok }: { label: string; value: string; ok: boolean | null }) {
  return (
    <>
      <span className="truncate text-muted" title={label}>
        {label}
      </span>
      <span className={ok === false ? 'text-right tabular-nums text-red-600' : ok ? 'text-right tabular-nums text-emerald-700' : 'text-right tabular-nums'}>{value}</span>
    </>
  )
}

function useDraft(value: number) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return [draft, setDraft] as const
}

function SliderRow({ label, value, min, max, step, aria, right, onDraft, onCommit }: { label: string; value: number; min: number; max: number; step: number; aria: string; right: string; onDraft: (x: number) => void; onCommit: (x: number) => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-[150px] shrink-0 text-sm tabular-nums">{label}</span>
      <Slider aria-label={aria} value={[value]} min={min} max={max} step={step} tone="ink" onValueChange={([x]) => x !== undefined && onDraft(x)} onValueCommit={([x]) => x !== undefined && onCommit(x)} />
      <span className="w-[120px] shrink-0 text-right text-xs text-muted">{right}</span>
    </div>
  )
}

function Controls({ level, choice, commit }: { level: LevelMeta; choice: FieldChoice; commit: (p: FieldChoice) => void }) {
  const tb = level.threeBody
  if (level.tour) return <TourControl level={level} choice={choice} commit={commit} />
  if (tb?.kind === 'l1') return <TliControl level={level} choice={choice} commit={commit} />
  if (tb?.kind === 'halo') return <TrimControl level={level} choice={choice} commit={commit} />
  if (tb?.kind === 'capture') return <CaptureControl level={level} choice={choice} commit={commit} />
  if (level.binaryHop) return <HopControls level={level} choice={choice} commit={commit} />
  return <NBodyControls level={level} choice={choice} commit={commit} />
}

interface CtlProps {
  level: LevelMeta
  choice: FieldChoice
  commit: (p: FieldChoice) => void
}

/** Act XIII: each level's one knob (revolutions per slot, PDI range, periapsis aim, the tour). */
function TourControl({ level, choice, commit }: CtlProps) {
  const k = tourKnob(level, choice)
  const [draft, setDraft] = useDraft(k?.value ?? 0)
  if (!k) return null
  const shown = tourKnob(level, { tour: draft }) ?? k
  return <SliderRow label={shown.label} aria={k.aria} value={draft} min={k.knob.min} max={k.knob.max} step={k.knob.step} right={k.right} onDraft={setDraft} onCommit={(x) => commit({ tour: x })} />
}

function TliControl({ level, choice, commit }: CtlProps) {
  const t = level.threeBody!.tli!
  const [draft, setDraft] = useDraft(choice.tliMs ?? t.defaultMs)
  return <SliderRow label={`TLI ${Math.round(draft).toLocaleString('en-US')} m/s`} aria="TLI delta-v" value={draft} min={t.minMs} max={t.maxMs} step={1} right={`from ${level.threeBody!.parkingKm ?? 200} km`} onDraft={setDraft} onCommit={(x) => commit({ tliMs: x })} />
}

function TrimControl({ level, choice, commit }: CtlProps) {
  const h = level.threeBody!.halo!
  const [draft, setDraft] = useDraft(choice.trimDays ?? h.defaultDays)
  return <SliderRow label={draft > 0 ? `Trim every ${draft} d` : 'No trims'} aria="Trim interval" value={draft} min={0} max={h.maxDays} step={1} right="0: never trim" onDraft={setDraft} onCommit={(x) => commit({ trimDays: x })} />
}

function CaptureControl({ level, choice, commit }: CtlProps) {
  const c = level.threeBody!.capture!
  const spec = level.threeBody!
  const route = choice.route ?? c.defaultRoute
  const [draft, setDraft] = useDraft(choice.arc ?? c.defaultArc)
  const day = captureArc(spec, { route, arc: Math.round(draft) })?.day
  return (
    <div className="flex items-center gap-3">
      <div className="flex shrink-0 rounded-[10px] border border-line bg-white/70 p-[3px]" role="radiogroup" aria-label="Route">
        {(['hohmann', 'wsb'] as const).map((r) => (
          <Button key={r} variant="segment" size="sm" className="h-[24px] px-2.5 text-xs" role="radio" aria-checked={route === r} data-active={route === r} onClick={() => commit({ route: r })}>
            {r === 'hohmann' ? 'Hohmann' : 'Low-energy'}
          </Button>
        ))}
      </div>
      <Slider aria-label="Launch day" value={[draft]} min={0} max={WSB_ARCS.length - 1} step={1} tone="ink" onValueChange={([x]) => x !== undefined && setDraft(x)} onValueCommit={([x]) => x !== undefined && commit({ arc: x })} />
      <span className="w-[112px] shrink-0 text-right text-sm tabular-nums">Launch day {day !== undefined ? day.toFixed(1) : '—'}</span>
    </div>
  )
}

/** Act X: 10.2 the capture radius; 10.3 the target radius and the time of flight (one row). */
function NBodyControls({ level, choice, commit }: CtlProps) {
  const nb = level.nbody
  if (nb?.kind === 'binary') return <CaptureRadiusControl level={level} choice={choice} commit={commit} />
  if (nb?.kind === 'galaxy') return <TransferControl level={level} choice={choice} commit={commit} />
  return null
}

function CaptureRadiusControl({ level, choice, commit }: CtlProps) {
  const spec = level.nbody!
  const c = spec.capture!
  const [draft, setDraft] = useDraft(captureAbOf(spec, choice))
  return <SliderRow label={`Capture at ${draft.toFixed(1)} a_b`} aria="Capture radius" value={draft} min={c.minAb} max={c.maxAb} step={c.stepAb} right={`a_b = ${spec.system.aAu} AU`} onDraft={setDraft} onCommit={(x) => commit({ captureAb: x })} />
}

function TransferControl({ level, choice, commit }: CtlProps) {
  const spec = level.nbody!
  const t = spec.transfer!
  const [ab, setAb] = useDraft(targetAbOf(spec, choice))
  const [days, setDays] = useDraft(tofDaysOf(spec, choice))
  return (
    <div className="flex items-center gap-3">
      <span className="w-[86px] shrink-0 text-sm tabular-nums">To {ab.toFixed(1)} a_b</span>
      <Slider aria-label="Target radius" value={[ab]} min={t.minAb} max={t.maxAb} step={t.stepAb} tone="ink" onValueChange={([x]) => x !== undefined && setAb(x)} onValueCommit={([x]) => x !== undefined && commit({ targetAb: x })} />
      <span className="w-[64px] shrink-0 text-right text-sm tabular-nums">in {days} d</span>
      <Slider aria-label="Time of flight" value={[days]} min={t.minDays} max={t.maxDays} step={1} tone="ink" onValueChange={([x]) => x !== undefined && setDays(x)} onValueCommit={([x]) => x !== undefined && commit({ tofDays: x })} />
    </div>
  )
}

/** 12.4: the planet to hop to and the time of flight (one row). */
function HopControls({ level, choice, commit }: CtlProps) {
  const spec = level.binaryHop!
  const t = spec.tof
  const target = hopTargetOf(spec, choice)
  const [days, setDays] = useDraft(hopTofOf(spec, choice))
  return (
    <div className="flex items-center gap-3">
      <div className="flex shrink-0 rounded-[10px] border border-line bg-white/70 p-[3px]" role="radiogroup" aria-label="Target planet">
        {spec.targets.map((id) => {
          const p = spec.planets.find((x) => x.id === id)!
          return (
            <Button key={id} variant="segment" size="sm" className="h-[24px] px-2.5 text-xs" role="radio" aria-checked={target === id} data-active={target === id} onClick={() => commit({ hopTarget: id })}>
              {p.candidate ? `${p.name} (unconfirmed)` : p.name}
            </Button>
          )
        })}
      </div>
      <span className="w-[64px] shrink-0 text-right text-sm tabular-nums">in {days} d</span>
      <Slider aria-label="Time of flight" value={[days]} min={t.minDays} max={t.maxDays} step={t.stepDays} tone="ink" onValueChange={([x]) => x !== undefined && setDays(x)} onValueCommit={([x]) => x !== undefined && commit({ tofDays: x })} />
    </div>
  )
}

const PLOT = 112

/** The plan in the plot's frame: bodies, labelled points, zero-velocity curves, rings and the planned path. */
function Plot({ preview }: { preview: FieldPreview }) {
  const p = preview.plot
  const k = PLOT / (2 * p.extent)
  const X = (x: number) => (x - p.cx + p.extent) * k
  const Y = (y: number) => (p.extent - y) * k
  const { path, zvc } = useMemo(() => {
    const kk = PLOT / (2 * p.extent)
    const x = (v: number) => ((v - p.cx + p.extent) * kk).toFixed(1)
    const y = (v: number) => ((p.extent - v) * kk).toFixed(1)
    const a: string[] = []
    for (let i = 0; i + 1 < p.path.length; i += 2) a.push(`${i === 0 ? 'M' : 'L'}${x(p.path[i]!)} ${y(p.path[i + 1]!)}`)
    const z: string[] = []
    const s = p.zvc
    if (s) for (let i = 0; i + 3 < s.length; i += 4) z.push(`M${x(s[i]!)} ${y(s[i + 1]!)}L${x(s[i + 2]!)} ${y(s[i + 3]!)}`)
    return { path: a.join(''), zvc: z.join('') }
  }, [p])
  return (
    <svg viewBox={`0 0 ${PLOT} ${PLOT}`} width={PLOT} height={PLOT} className="shrink-0 rounded-md border border-line bg-white/60" role="img" aria-label="Planned path">
      <defs>
        <clipPath id="field-plot">
          <rect width={PLOT} height={PLOT} />
        </clipPath>
      </defs>
      <g clipPath="url(#field-plot)">
        {zvc && <path d={zvc} stroke="#94A3B8" strokeWidth={1} fill="none" />}
        {p.rings.map((r, i) => (
          <circle key={i} cx={X(0)} cy={Y(0)} r={r.r * k} fill="none" stroke={r.color} strokeWidth={1} strokeDasharray={r.dash ? '3 3' : undefined} />
        ))}
        {path && <path d={path} stroke="#F97316" strokeWidth={1.5} fill="none" />}
        {p.bodies.map((b) => (
          <circle key={b.name} cx={X(b.x)} cy={Y(b.y)} r={Math.max(2.5, b.r * k)} fill={b.color} />
        ))}
        {p.points.map((q) => (
          <g key={q.name}>
            <path d={`M${X(q.x) - 3} ${Y(q.y)}h6M${X(q.x)} ${Y(q.y) - 3}v6`} stroke="#0F172A" strokeWidth={1} />
            <text x={X(q.x) + 4} y={Y(q.y) - 4} fontSize={9} fill="#0F172A">
              {q.name}
            </text>
          </g>
        ))}
      </g>
    </svg>
  )
}
