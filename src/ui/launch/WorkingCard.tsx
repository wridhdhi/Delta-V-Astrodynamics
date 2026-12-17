import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { FlightHud } from '@/game/hud'
import { R_EARTH } from '@/sim/constants'
import { useWorkingOpen } from '@/store/working'
import { fmtKm, fmtMinSec } from '../format'

/** Radians → degrees. */
const DEG = 180 / Math.PI
/** Angle wrapped to [0, 2π). */
const wrap = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)

/**
 * Where Will It Be?: the worked answer, step by step, ν → E → M → t. Opened
 * from the Mission card (it costs the ★★★) or shown after the flight.
 */
export function WorkingCard({ hud }: { hud: FlightHud }) {
  const open = useWorkingOpen((s) => s.open)
  const setOpen = useWorkingOpen((s) => s.setOpen)
  const d = hud.predict
  const w = d?.working
  if (!d || !w || !open) return null
  const r = R_EARTH + d.crossAltitude
  const p = d.a * (1 - d.e * d.e)
  const cosNu = (p / r - 1) / d.e
  const E0 = 2 * Math.atan(Math.sqrt((1 - d.e) / (1 + d.e)) * Math.tan((d.nu0Deg / DEG) / 2))
  const dM = wrap(w.M - w.M0)
  return (
    <section className="hud-card absolute left-[504px] top-16 flex w-[360px] flex-col gap-2 p-4 text-xs" aria-label="Working">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Working · Kepler’s equation</h2>
        <Button size="icon" variant="ghost" className="size-6" aria-label="Hide the working" onClick={() => setOpen(false)}>
          <X />
        </Button>
      </div>
      <Step n={1} title="Where on the orbit is r = R + 400 km?">
        p = a(1 − e²) = {fmtKm(p)} km, r = {fmtKm(r)} km
        <br />
        cos ν = (p/r − 1)/e = {cosNu.toFixed(4)} → ν = ±{(Math.acos(cosNu) * DEG).toFixed(2)}°
        <br />
        Next one ahead of ν₀ = {d.nu0Deg.toFixed(0)}°: ν = {w.nuDeg.toFixed(2)}° ({w.outbound ? 'climbing' : 'falling'})
      </Step>
      <Step n={2} title="Eccentric anomaly">
        tan(E/2) = √((1 − e)/(1 + e)) · tan(ν/2)
        <br />E = {(w.E * DEG).toFixed(2)}° ({w.E.toFixed(4)} rad); at ν₀, E₀ = {wrap(E0).toFixed(4)} rad
      </Step>
      <Step n={3} title="Mean anomaly: Kepler’s equation">
        M = E − e sin E = {wrap(w.M).toFixed(4)} rad; M₀ = {wrap(w.M0).toFixed(4)} rad
      </Step>
      <Step n={4} title="Time: M grows at n">
        t = (M − M₀)/n = {dM.toFixed(4)} / {d.n.toExponential(4)} rad/s = {w.t.toFixed(1)} s → {fmtMinSec(w.t)}
      </Step>
    </section>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-semibold">
        {n}. {title}
      </span>
      <span className="tabular-nums text-muted">{children}</span>
    </div>
  )
}