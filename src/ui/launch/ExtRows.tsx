import { Check, X } from 'lucide-react'
import type { FlightHud } from '@/game/hud'
import { extDebriefRows } from '@/game/realHud'
import type { FlightResult } from '@/game/session'
import { useFlight } from '@/store/flight'
import { ProgressLine } from './parts'

/**
 * Acts VIII and X (10.1): the Mission card's rows, built from the sim by
 * game/realHud.ts (mean elements, the watch's measured drifts).
 */
export function ExtRows({ hud }: { hud: FlightHud }) {
  const x = hud.ext!
  return (
    <>
      {x.rows.map((r) => (
        <div key={r.label} className="flex flex-col gap-1.5">
          <div className="flex justify-between gap-2 text-xs">
            <span className={r.warn ? 'truncate font-semibold text-red' : 'truncate'}>{r.label}</span>
            <span className="shrink-0 tabular-nums">
              {r.value}
              {r.goal ? <span className="text-muted"> / {r.goal}</span> : null}
            </span>
          </div>
          {r.progress !== undefined && <ProgressLine value={r.progress} tone={r.ok === false ? 'red' : r.ok ? 'emerald' : 'ink'} />}
        </div>
      ))}
    </>
  )
}

/** The Debrief table rows of an Act VIII / 10.1 flight. */
export function ExtDebriefRows({ r }: { r: FlightResult }) {
  const session = useFlight((s) => s.session)
  if (!session) return null
  return (
    <>
      {extDebriefRows(r, session).map((row) => (
        <Row key={row.label} label={row.label} value={row.value} goal={row.goal ?? ''} ok={row.ok} />
      ))}
    </>
  )
}

function Row({ label, value, goal, ok }: { label: string; value: string; goal: string; ok: boolean | undefined }) {
  return (
    <>
      <span>{label}</span>
      <span className="text-right">{value}</span>
      <span className="text-right text-muted">{goal}</span>
      <span className="flex items-center">{ok === undefined ? null : ok ? <Check className="size-3.5" /> : <X className="size-3.5 text-red" />}</span>
    </>
  )
}
