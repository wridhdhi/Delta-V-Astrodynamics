import { Check, X } from 'lucide-react'
import type { FlightHud } from '@/game/hud'
import type { FlightResult } from '@/game/session'
import { ProgressLine } from './parts'

/**
 * Acts IX–X: the mission rows of a three-body or n-body flight. The next
 * burn and the progress to the goal, then the level's own read-outs (each
 * formatted from sim state by the level logic, units included).
 */
export function FieldRows({ hud }: { hud: FlightHud }) {
  const f = hud.field!
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <div className="flex justify-between gap-2 text-xs">
          <span className="truncate">{f.fiction ? <span className="mr-1 font-semibold text-red">Fiction drive ·</span> : null}{f.status}</span>
          {f.progress !== null && <span className="shrink-0 tabular-nums">{Math.round(f.progress * 100)}%</span>}
        </div>
        <ProgressLine value={f.progress ?? 0} tone={f.progress !== null && f.progress >= 1 ? 'emerald' : 'ink'} />
      </div>
      <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-xs tabular-nums">
        {f.rows.map((r) => (
          <FieldValue key={r.label} label={r.label} value={r.value} ok={r.ok} />
        ))}
      </div>
    </>
  )
}

function FieldValue({ label, value, ok }: { label: string; value: string; ok: boolean | null }) {
  return (
    <>
      <span className="truncate text-muted" title={label}>
        {label}
      </span>
      <span className={ok === false ? 'text-right text-red' : 'text-right'}>{value}</span>
    </>
  )
}

/** The Debrief table of a three-body or n-body flight: each burn and the end state as flown. */
export function FieldDebriefRows({ r }: { r: FlightResult }) {
  const rows = r.field?.rows ?? []
  return (
    <>
      {rows.map((row, i) => (
        <span key={i} className="contents">
          <span>{row.label}</span>
          <span className="text-right">{row.value}</span>
          <span className="text-right text-muted" />
          <span className="flex items-center">{row.ok === null ? null : row.ok ? <Check className="size-3.5" /> : <X className="size-3.5 text-red" />}</span>
        </span>
      ))}
    </>
  )
}
