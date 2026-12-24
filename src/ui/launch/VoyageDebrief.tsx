import { Check, X } from 'lucide-react'
import type { FlightHud } from '@/game/hud'
import type { FlightResult } from '@/game/session'
import { fmtVoyageDistance } from '@/game/voyageHud'
import { formatMET } from '../format'

const km = (m: number | null) => (m === null || !Number.isFinite(m) ? '—' : `${Math.round(m / 1000).toLocaleString('en-US')} km`)
const c3 = (x: number | null) => (x === null ? '—' : `${(x / 1e6).toFixed(2)} km²/s²`)
const ms = (x: number) => `${Math.round(x).toLocaleString('en-US')} m/s`

/** Act VI: the Debrief table of a voyage: the pass or the capture orbit, the departure, each burn as flown. */
export function VoyageDebriefRows({ hud, r }: { hud: FlightHud; r: FlightResult }) {
  const v = hud.voyage!
  const g = v.goal
  const f = r.voyage
  const band = g.type === 'flyby' ? `≥ ${g.periapsisMinKm.toLocaleString('en-US')} km` : `${g.periapsisMinKm.toLocaleString('en-US')}–${g.periapsisMaxKm.toLocaleString('en-US')} km`
  const plannedDv = f?.planned.ideal ?? null
  return (
    <>
      <Row label={`${v.targetName}'s SOI`} value={f?.soiMet != null ? `at ${formatMET(f.soiMet)}` : r.goal?.soi === false ? 'never reached' : v.inTargetSoi ? 'inside' : '—'} goal="enter" ok={r.goal?.soi} />
      {f?.vInfIn != null && <Row label="v∞ on arrival" value={`${(f.vInfIn / 1000).toFixed(3)} km/s`} goal={f.planned.vInf !== null ? `plan ${(f.planned.vInf / 1000).toFixed(3)}` : ''} ok={undefined} />}
      {g.type === 'capture' ? (
        <>
          <Row label="Periapsis" value={km(r.peAlt)} goal={band} ok={r.goal?.periapsis} />
          <Row label="Apoapsis" value={Number.isFinite(r.apAlt) ? fmtVoyageDistance(r.apAlt) : 'unbound'} goal={`≤ ${fmtVoyageDistance(g.apoapsisMaxKm * 1000)}`} ok={r.goal?.apoapsis ?? r.goal?.captured} />
        </>
      ) : (
        <Row label="Lowest pass" value={km(f?.periapsisAlt ?? null)} goal={band} ok={r.goal?.periapsis} />
      )}
      {g.type === 'flyby' && (
        <Row label="Perihelion after" value={f?.after ? `${f.after.perihelionAu.toFixed(3)} AU` : '—'} goal={`≤ ${g.perihelionMaxAu.toFixed(2)} AU`} ok={r.goal?.perihelion} />
      )}
      {f?.departureC3 != null && <Row label="Departure C3" value={c3(f.departureC3)} goal={f.c3Min !== null ? `least ${c3(f.c3Min)}` : ''} ok={undefined} />}
      {f?.burns.map((b, i) => <Row key={i} label={`${b.stage === 'kick' ? 'Departure stage' : b.stage === 'sat' ? 'Ion engine' : b.stage} · ${formatMET(b.met)}`} value={ms(b.dv)} goal="" ok={undefined} />)}
      {f && <Row label="Δv spent" value={ms(f.dvSpent)} goal={plannedDv !== null ? `plan ${ms(plannedDv)}` : ''} ok={undefined} />}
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
