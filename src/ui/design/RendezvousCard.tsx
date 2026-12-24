import { useEffect, useMemo, useRef } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { getLevel, type LevelMeta } from '@/game/levels'
import {
  catchUpOrbit,
  dockIdealDv,
  fuelForDv,
  lambertCost,
  navBest,
  navCost,
  navSigmas,
  phasingGainDeg,
  porkchop,
  rendezvousChoice,
  TARGET_PORT,
} from '@/game/rendezvous'
import { cn } from '@/lib/utils'
import { MU, R_EARTH } from '@/sim/constants'
import { DOCK } from '@/sim/rcs'
import { useApp } from '@/store/app'
import { useDesign, useDesignDerived, usePlanChoice } from '@/store/design'
import { SaveLaunchButtons } from './AutosizeCard'

const min = (s: number) => `${(s / 60).toFixed(1)} min`
const ms = (x: number) => `${x.toFixed(2)} m/s`

/**
 * Act V planner: what the player chooses for the meeting, with the numbers
 * each choice costs. Phasing: revolutions (vis-viva); Lambert: a porkchop
 * map of departure × flight time (the Lambert solver on every cell);
 * navigation: the burn time (Δv against the filter's predicted miss);
 * docking: the approach speed (2v + 2nL). Every number is computed, none typed.
 */
export function RendezvousCard({ onSave }: { onSave: () => void }) {
  const levelId = useApp((s) => s.levelId)
  const level = getLevel(levelId)
  const plan = usePlanChoice()
  const set = useDesign((s) => s.setRendezvousPlan)
  const d = useDesignDerived()
  const rv = level.rendezvous
  if (!rv) return null
  const have = d.byStage.sat.dv
  const choice = rendezvousChoice(level, plan)
  return (
    <section className="hud-card absolute bottom-3 right-3 flex w-[512px] flex-col gap-3 p-4" aria-label="Rendezvous planner">
      <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5">
        {rv.mode === 'phasing' && <Phasing level={level} revs={choice.revs} have={have} onRevs={(n) => set(levelId, { catchUpRevs: n })} />}
        {rv.mode === 'lambert' && (
          <Lambert level={level} departS={choice.departS} tofS={choice.tofS} have={have} onPick={(dep, tof) => set(levelId, { lambertDepartS: dep, lambertTofS: tof })} />
        )}
        {rv.mode === 'nav' && <Nav level={level} burnS={choice.burnS} have={have} onBurn={(t) => set(levelId, { navBurnS: t })} />}
        {rv.mode === 'dock' && <Dock level={level} v={choice.approachMs} m0={d.spec.payloadMass + (d.spec.sat?.fuelMass ?? 0)} onSpeed={(v) => set(levelId, { approachMs: v })} />}
      </div>
      <SaveLaunchButtons onSave={onSave} />
    </section>
  )
}

function Head({ title, ok, text }: { title: string; ok: boolean; text: string }) {
  return (
    <div className="flex items-center justify-between">
      <h2 className="text-base font-semibold">{title}</h2>
      <Badge dot={ok ? 'emerald' : 'red'}>{text}</Badge>
    </div>
  )
}

function Phasing({ level, revs, have, onRevs }: { level: LevelMeta; revs: number; have: number; onRevs: (n: number) => void }) {
  const ph = level.rendezvous!.phasing!
  const r0 = R_EARTH + level.start!.altitudeKm * 1000
  const gain = phasingGainDeg(level, r0)
  const rows = Array.from({ length: ph.maxRevs - ph.minRevs + 1 }, (_, i) => ({ n: ph.minRevs + i, o: catchUpOrbit(gain, ph.minRevs + i, r0, MU) }))
  const chosen = catchUpOrbit(gain, revs, r0, MU)
  return (
    <>
      <Head title="Phasing planner" ok={have >= 2 * chosen.dv} text={`RCS holds ${Math.round(have)} m/s`} />
      <div className="flex items-center gap-3">
        <span className="w-[118px] shrink-0 text-sm">
          {revs} revolutions
        </span>
        <Slider aria-label="Phasing revolutions" value={[revs]} min={ph.minRevs} max={ph.maxRevs} step={1} tone="ink" onValueChange={([v]) => onRevs(v ?? ph.defaultRevs)} />
        <span className="w-[92px] shrink-0 text-right text-xs text-muted">gain {gain.toFixed(2)}°</span>
      </div>
      <div className="grid grid-cols-[1fr_76px_76px_76px_76px] gap-x-3 gap-y-0.5 text-xs">
        <span className="hud-label">Revolutions</span>
        <span className="hud-label text-right">Period</span>
        <span className="hud-label text-right">Perigee</span>
        <span className="hud-label text-right">Each burn</span>
        <span className="hud-label text-right">Total Δv</span>
        {rows.map(({ n, o }) => (
          <div key={n} className={cn('col-span-5 grid grid-cols-subgrid', n === revs ? 'font-semibold' : 'text-muted')}>
            <span>
              {n} · {(gain / n).toFixed(2)}°/rev{n === revs ? ' · flown' : ''}
            </span>
            <span className="text-right">{min(o.period)}</span>
            <span className="text-right">{(o.perigeeAlt / 1000).toFixed(0)} km</span>
            <span className="text-right">{o.dv.toFixed(1)} m/s</span>
            <span className={cn('text-right', have < 2 * o.dv && 'text-red')}>{(2 * o.dv).toFixed(1)} m/s</span>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">T₁ = T₀ · (1 − Δθ / (360° · N)). Brake to drop into it; N revolutions later burn the same back. Fewer revolutions dip deeper and cost more.</p>
    </>
  )
}

function Lambert({ level, departS, tofS, have, onPick }: { level: LevelMeta; departS: number; tofS: number; have: number; onPick: (d: number, t: number) => void }) {
  const pc = useMemo(() => porkchop(level, MU), [level])
  const cost = lambertCost(level, departS, tofS, MU)
  const ref = useRef<HTMLCanvasElement>(null)
  const lb = level.rendezvous!.lambert!
  const W = 448, H = 168
  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    const nd = pc.departs.length, nt = pc.tofs.length
    const cw = W / nd, ch = H / nt
    const lo = pc.min.total
    const hi = Math.min(have, lo * 3)
    ctx.clearRect(0, 0, W, H)
    for (let i = 0; i < nd; i++) {
      for (let j = 0; j < nt; j++) {
        const x = pc.total[i]![j]!
        // Light (cheap) to dark (dear); cells past what the tank holds stay blank.
        if (!Number.isFinite(x) || x > have) {
          ctx.fillStyle = '#F2F2F0'
        } else {
          const k = Math.min(1, Math.max(0, (x - lo) / Math.max(1e-6, hi - lo)))
          const l = 92 - 62 * k
          ctx.fillStyle = `hsl(210 60% ${l}%)`
        }
        ctx.fillRect(i * cw, H - (j + 1) * ch, Math.ceil(cw), Math.ceil(ch))
      }
    }
    const px = (t: number) => ((t - lb.departMinS) / (lb.departMaxS - lb.departMinS)) * (W - cw) + cw / 2
    const py = (t: number) => H - (((t - lb.tofMinS) / (lb.tofMaxS - lb.tofMinS)) * (H - ch) + ch / 2)
    ctx.strokeStyle = '#E8590C'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(px(departS), py(tofS), 5, 0, 2 * Math.PI)
    ctx.stroke()
    ctx.fillStyle = '#111'
    ctx.beginPath()
    ctx.arc(px(pc.min.departS), py(pc.min.tofS), 2.5, 0, 2 * Math.PI)
    ctx.fill()
  }, [pc, departS, tofS, have, lb])
  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    const fy = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))
    const i = Math.min(pc.departs.length - 1, Math.floor(fx * pc.departs.length))
    const j = Math.min(pc.tofs.length - 1, Math.floor(fy * pc.tofs.length))
    onPick(pc.departs[i]!, pc.tofs[j]!)
  }
  const over = cost ? ((cost.total - pc.min.total) / pc.min.total) * 100 : null
  return (
    <>
      <Head title="Porkchop planner" ok={cost !== null && cost.total <= have} text={`RCS holds ${Math.round(have)} m/s`} />
      <div className="flex gap-2">
        <div className="flex w-6 items-center justify-center">
          <span className="hud-label -rotate-90 whitespace-nowrap">flight time</span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <canvas ref={ref} width={W} height={H} className="h-auto w-full cursor-crosshair rounded-md border border-line" onClick={pick} aria-label="Porkchop map: departure across, flight time up; click a cell" />
          <div className="flex justify-between text-[11px] text-muted">
            <span>leave T+{min(lb.departMinS)}</span>
            <span>departure</span>
            <span>T+{min(lb.departMaxS)}</span>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-x-3 text-xs">
        <span className="hud-label">Leave</span>
        <span className="hud-label">Fly</span>
        <span className="hud-label">Δv₁ + Δv₂</span>
        <span className="hud-label">Transfer</span>
        <span>T+{min(departS)}</span>
        <span>{min(tofS)}</span>
        <span className={cn(cost && cost.total > have && 'text-red')}>{cost ? `${cost.dv1.toFixed(1)} + ${cost.dv2.toFixed(1)} = ${cost.total.toFixed(1)} m/s` : 'no transfer'}</span>
        <span>{cost ? `Δν ${cost.dnuDeg.toFixed(0)}°` : '—'}</span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted">
          Cheapest: {pc.min.total.toFixed(1)} m/s, leave T+{min(pc.min.departS)}, fly {min(pc.min.tofS)}
          {over !== null ? ` · yours +${over.toFixed(1)}%` : ''}. Near Δν = 180° it is a Hohmann.
        </p>
        <Button size="sm" onClick={() => onPick(pc.min.departS, pc.min.tofS)}>
          Cheapest
        </Button>
      </div>
    </>
  )
}

const NAV_SAMPLES = 24

function Nav({ level, burnS, have, onBurn }: { level: LevelMeta; burnS: number; have: number; onBurn: (t: number) => void }) {
  const nv = level.rendezvous!.nav!
  const curve = useMemo(
    () =>
      Array.from({ length: NAV_SAMPLES }, (_, i) => {
        const t = nv.burnMinS + ((nv.burnMaxS - nv.burnMinS) * i) / (NAV_SAMPLES - 1)
        return { t, dv: navCost(level, t, MU)?.total ?? NaN, ...navSigmas(level, t, MU) }
      }),
    [level, nv],
  )
  const best = useMemo(() => navBest(level, MU), [level])
  const at = useMemo(() => ({ dv: navCost(level, burnS, MU)?.total ?? NaN, ...navSigmas(level, burnS, MU) }), [level, burnS])
  const goal = level.goal.type === 'rendezvous' ? level.goal.rangeMaxM : 0
  const W = 448, H = 120
  const tx = (t: number) => ((t - nv.burnMinS) / (nv.burnMaxS - nv.burnMinS)) * W
  const missMax = Math.max(goal * 4, 1)
  const dvMax = Math.max(...curve.map((c) => c.dv).filter(Number.isFinite)) * 1.05
  const yMiss = (m: number) => H - (Math.min(m, missMax) / missMax) * H
  const yDv = (v: number) => H - (v / dvMax) * H
  const line = (f: (c: (typeof curve)[number]) => number) => curve.map((c, i) => `${i ? 'L' : 'M'}${tx(c.t).toFixed(1)},${f(c).toFixed(1)}`).join(' ')
  return (
    <>
      <Head title="Navigation planner" ok={at.dv <= have && at.miss <= goal} text={at.miss <= goal ? `1σ miss ${at.miss.toFixed(0)} m` : `1σ miss ${at.miss.toFixed(0)} m > ${goal} m`} />
      <div className="flex items-center gap-3">
        <span className="w-[118px] shrink-0 text-sm">Burn at T+{min(burnS)}</span>
        <Slider aria-label="Transfer burn time" value={[burnS]} min={nv.burnMinS} max={nv.burnMaxS} step={10} tone="ink" onValueChange={([v]) => onBurn(v ?? nv.defaultBurnS)} />
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full rounded-md border border-line" role="img" aria-label="Predicted miss and Δv against the burn time">
        <line x1={0} x2={W} y1={yMiss(goal)} y2={yMiss(goal)} stroke="#C9C9C4" strokeDasharray="3 3" />
        <path d={line((c) => yMiss(c.miss))} fill="none" stroke="#E8590C" strokeWidth={2} />
        <path d={line((c) => yDv(c.dv))} fill="none" stroke="#1C6FD1" strokeWidth={2} />
        <line x1={tx(burnS)} x2={tx(burnS)} y1={0} y2={H} stroke="#111" />
        <text x={4} y={yMiss(goal) - 3} fontSize={10} fill="#6B6B66">goal {goal} m</text>
      </svg>
      <div className="grid grid-cols-4 gap-x-3 text-xs">
        <span className="hud-label">Fixes by the burn</span>
        <span className="hud-label">σ at the burn</span>
        <span className="hud-label text-orange">1σ miss</span>
        <span className="hud-label text-blue">Δv</span>
        <span>{at.measurements}</span>
        <span>{at.atBurn.toFixed(1)} m</span>
        <span>{at.miss.toFixed(1)} m</span>
        <span>{ms(at.dv)}</span>
      </div>
      <p className="text-xs text-muted">
        The covariance shrinks with each fix (every {nv.sensor.period} s inside {(nv.sensor.maxRange / 1000).toFixed(0)} km); the miss is what the estimate's error grows to by arrival at T+{min(nv.arriveS)}. Cheapest transfer {ms(best.total)} at T+{min(best.burnS)}.
      </p>
    </>
  )
}

function Dock({ level, v, m0, onSpeed }: { level: LevelMeta; v: number; m0: number; onSpeed: (v: number) => void }) {
  const dk = level.rendezvous!.dock!
  const L = Math.max(0, -(level.rendezvous!.startRel?.r[1] ?? 0) - TARGET_PORT - DOCK.portStation)
  const dv = dockIdealDv(level, v, MU)
  const a = R_EARTH + level.rendezvous!.target.altitudeKm * 1000
  const n = Math.sqrt(MU / a ** 3)
  const within = level.goal.type === 'rendezvous' ? level.goal.withinS : Infinity
  const t = L / v
  const fuel = fuelForDv(m0, dv)
  return (
    <>
      <Head title="Approach planner" ok={t < within} text={t < within ? `${min(t)} on V-bar` : `over the ${min(within)} limit`} />
      <div className="flex items-center gap-3">
        <span className="w-[118px] shrink-0 text-sm">Close at {v.toFixed(2)} m/s</span>
        <Slider aria-label="Approach speed" value={[v]} min={dk.minMs} max={dk.maxMs} step={0.01} tone="ink" onValueChange={([x]) => onSpeed(x ?? dk.defaultMs)} />
      </div>
      <div className="grid grid-cols-4 gap-x-3 text-xs">
        <span className="hud-label">Gap</span>
        <span className="hud-label">Time</span>
        <span className="hud-label">Δv = 2v + 2nL</span>
        <span className="hud-label">Hydrazine</span>
        <span>{L.toFixed(0)} m</span>
        <span>{min(t)}</span>
        <span>
          2·{v.toFixed(2)} + 2·{(n * 1000).toFixed(3)}·10⁻³·{L.toFixed(0)} = {ms(dv)}
        </span>
        <span>{fuel.toFixed(2)} kg</span>
      </div>
      <p className="text-xs text-muted">
        Moving along V-bar pushes the chaser up by 2nẏ: the quads cancel it all the way in. The last metres close at 0.07 m/s. Contact needs {DOCK.closingMin}–{DOCK.closingMax} m/s, under {DOCK.lateralMax} m off the line and {DOCK.angleMaxDeg}° of tilt.
      </p>
    </>
  )
}
