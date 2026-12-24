import type { ReactNode } from 'react'
import type { FlightHud } from '@/game/hud'
import { fmtVoyageDistance } from '@/game/voyageHud'
import { fmtKm, fmtKms } from '../format'
import { ProgressLine } from './parts'

/** km²/s² from m²/s². */
const c3Text = (c3: number) => (c3 / 1e6).toFixed(2)

/**
 * Act VI: the mission rows of a voyage. The target's distance and sphere of
 * influence, the periapsis about it against the goal band, and the goal's
 * own third number (apoapsis, departure C3, perihelion). All from the sim.
 */
export function VoyageRows({ hud }: { hud: FlightHud }) {
  const v = hud.voyage!
  const g = v.goal
  const inside = v.inTargetSoi
  const band = g.type === 'flyby' ? `≥ ${g.periapsisMinKm.toLocaleString('en-US')} km` : `${g.periapsisMinKm.toLocaleString('en-US')}–${g.periapsisMaxKm.toLocaleString('en-US')} km`
  const peOk = inside && v.peAlt >= g.periapsisMinKm * 1000 && (g.type === 'flyby' || v.peAlt <= g.periapsisMaxKm * 1000)
  const pass = v.lowestAlt !== null && !inside ? v.lowestAlt : null

  return (
    <>
      <Row
        label={inside ? `In ${v.targetName}'s sphere of influence` : `To ${v.targetName} · SOI ${fmtVoyageDistance(v.targetSoi)}`}
        value={inside ? `${fmtVoyageDistance(v.toTarget)} · v∞ ${v.vInf !== null ? `${fmtKms(v.vInf, 2)} km/s` : 'bound'}` : `${fmtVoyageDistance(v.toTarget)} · about ${v.bodyName}`}
      >
        <ProgressLine value={inside ? 1 : Math.min(1, v.targetSoi / Math.max(1, v.toTarget))} tone={inside ? 'emerald' : 'ink'} />
      </Row>
      <Row
        label={inside ? 'Periapsis' : pass !== null ? `Lowest pass over ${v.targetName}` : `Periapsis aimed at ${v.targetName}`}
        value={
          inside
            ? `${v.peAlt < 0 ? 'below the surface' : `${fmtKm(v.peAlt)} km`} / ${band}`
            : pass !== null
              ? `${fmtKm(pass)} km / ${band}`
              : `${v.planPeAlt !== null ? `${fmtKm(v.planPeAlt)} km` : '—'} / ${band}`
        }
        warn={inside && v.peAlt < g.periapsisMinKm * 1000}
        muted={!inside && pass === null}
      >
        <ProgressLine value={inside ? (peOk ? 1 : 0.5) : 0} tone={peOk ? 'emerald' : inside && v.peAlt < g.periapsisMinKm * 1000 ? 'red' : 'ink'} />
      </Row>
      <ThirdRow hud={hud} />
    </>
  )
}

function ThirdRow({ hud }: { hud: FlightHud }) {
  const v = hud.voyage!
  const g = v.goal
  if (g.type === 'capture') {
    const max = g.apoapsisMaxKm * 1000
    const bound = v.inTargetSoi && Number.isFinite(v.apAlt)
    return (
      <Row
        label={bound ? 'Apoapsis' : `Energy about ${v.bodyName}`}
        value={bound ? `${fmtKm(v.apAlt)} km / ≤ ${fmtKm(max)} km` : `C3 ${c3Text(v.c3)} km²/s² · ${v.c3 < 0 ? 'bound' : 'unbound'}`}
        warn={bound && v.apAlt > max}
      >
        <ProgressLine value={bound ? Math.min(1, max / Math.max(1, v.apAlt)) : 0} tone={bound && v.apAlt <= max ? 'emerald' : 'ink'} tick={1} />
      </Row>
    )
  }
  if (g.type === 'encounter') {
    const flown = v.departureC3
    const min = v.planC3Min
    const value = flown ?? (v.body === 'earth' ? v.c3 : null)
    const over = value !== null && min !== null && min > 0 ? value / min - 1 : null
    return (
      <Row
        label={flown !== null ? 'Departure C3 · window least' : `C3 about ${v.bodyName} · window least`}
        value={`${value !== null ? c3Text(value) : '—'} / ${min !== null ? c3Text(min) : '—'} km²/s²${over !== null && flown !== null ? ` · +${(over * 100).toFixed(1)}%` : ''}`}
      >
        <ProgressLine value={value !== null && min !== null && value > 0 ? Math.min(1, value / Math.max(min, 1)) : 0} tone={over !== null && flown !== null && over < 0.05 ? 'emerald' : 'ink'} tick={1} />
      </Row>
    )
  }
  const q = v.after?.perihelionAu ?? v.helio?.perihelionAu ?? null
  const ok = v.after !== null && v.after.perihelionAu <= g.perihelionMaxAu
  return (
    <Row label={v.after ? 'Perihelion after the flyby' : v.helio ? 'Perihelion now' : 'Perihelion'} value={`${q !== null ? q.toFixed(3) : '—'} AU / ≤ ${g.perihelionMaxAu.toFixed(2)} AU`}>
      <ProgressLine value={q !== null ? Math.min(1, g.perihelionMaxAu / q) : 0} tone={ok ? 'emerald' : 'ink'} tick={1} />
    </Row>
  )
}

function Row({ label, value, muted, warn, children }: { label: string; value: string; muted?: boolean; warn?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between gap-2 text-xs">
        <span className={warn ? 'truncate font-semibold text-red' : 'truncate'}>{label}</span>
        <span className={muted ? 'shrink-0 text-muted' : 'shrink-0'}>{value}</span>
      </div>
      {children}
    </div>
  )
}
