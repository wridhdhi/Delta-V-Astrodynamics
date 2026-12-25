import { Badge } from '@/components/ui/badge'
import type { FlightHud } from '@/game/hud'
import { GRID_LABELS, labelRef } from '@/scene/launch/labels'
import { gridMinor, localGridStrength, PIP, zoomToHalfHeight } from '@/scene/launch/view'
import { useApp } from '@/store/app'
import { useFlight } from '@/store/flight'
import { useSkyDark } from '@/scene/launch/skyState'
import { cn } from '@/lib/utils'
import { fmtClock, fmtKm, fmtLat, fmtLon } from '../format'
import { fmtRel } from './rendezvousFormat'

/** Positioned by the scene each frame (translate3d from the top-left corner). */
const anchor = 'invisible absolute left-0 top-0 will-change-transform'
/** One astronomical unit, m (IAU 2012). */
const AU_M = 1.495978707e11
const apsisText = 'absolute left-3 top-[-22px] whitespace-nowrap text-xs font-medium group-data-[compact=true]:hidden'

/** Orbit labels, Ap/Pe markers and the rocket pill, drawn over the canvas and under the cards. */
export function SceneLabels({ hud }: { hud: FlightHud }) {
  const vehicleName = useApp((s) => s.vehicleName)
  // Over the dark Space sky, ink text cannot be read: these labels switch to light text.
  const dark = useSkyDark((s) => s.dark)
  const orbitZoom = useFlight((s) => s.zoomTarget >= PIP.fromZoom)
  // The ground grid's spacing at the zoom the view is heading to (the same rule the planet shader uses).
  const zoom = useFlight((s) => s.zoomTarget)
  const grid =
    localGridStrength(zoom) > 0.3 && typeof window !== 'undefined'
      ? gridMinor((2 * zoomToHalfHeight(zoom)) / window.innerHeight)
      : null
  const apText =
    hud.burning || !Number.isFinite(hud.timeToAp)
      ? `Predicted Ap · ${fmtKm(hud.apAlt)} km`
      : `Ap ${fmtKm(hud.apAlt)} km · in ${fmtClock(hud.timeToAp)}`

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div ref={labelRef('target')} className={cn(anchor, 'whitespace-nowrap text-xs font-medium', dark ? 'text-on-dark' : 'text-blue')}>
        Target orbit ·{' '}
        {hud.target.apoapsis !== hud.target.periapsis
          ? `${fmtKm(hud.target.periapsis)} × ${fmtKm(hud.target.apoapsis)} km${hud.target.argpDeg !== null ? ` · ω ${hud.target.argpDeg}°` : ''}`
          : `${fmtKm(hud.target.altitude)} km`}
      </div>
      <div ref={labelRef('burn')} className={cn(anchor, 'group')}>
        <span className="absolute -left-1 -top-1 size-2 rounded-full bg-orange" />
        <span className={cn(apsisText, dark ? 'text-on-dark' : 'text-orange')}>{hud.plan ? `Burn ${hud.plan.index + 1} ${hud.plan.at}` : 'Burn'}</span>
      </div>
      <div ref={labelRef('debris')} className={cn(anchor, 'group')}>
        <span className="absolute -left-1 -top-1 size-2 rotate-45 bg-red" />
        <span className={cn(apsisText, dark ? 'text-on-dark' : 'text-red')}>{hud.predict?.name ?? 'Debris'}</span>
      </div>
      <div ref={labelRef('slot')} className={cn(anchor, 'group')}>
        <span className="absolute -left-[5px] -top-[5px] size-2.5 rotate-45 border-[1.5px] border-blue bg-white" />
        {/* Below the marker: the vehicle's pill sits beside it as the satellite closes in. */}
        <span className={cn(apsisText, 'top-2.5 font-semibold', dark ? 'text-on-dark' : 'text-blue')}>
          {hud.slot ? `Slot ${fmtLon(hud.slot.lonGoalDeg, 0)}` : 'Slot'}
        </span>
      </div>
      <div ref={labelRef('ship')} className={cn(anchor, 'group')}>
        <span className="absolute -left-[6px] -top-[6px] size-3 rounded-full border-2 border-blue bg-white" />
        <span className={cn(apsisText, 'top-2.5 font-semibold text-blue [text-shadow:0_0_3px_#fff,0_0_3px_#fff,0_0_1px_#fff]')}>
          {hud.entry?.target ? `${hud.entry.target.name} · ${fmtKm(hud.entry.target.radius)} km circle` : 'Target'}
        </span>
      </div>
      <div ref={labelRef('station')} className={cn(anchor, 'group')}>
        <span className="absolute -left-[5px] -top-[5px] size-2.5 border-[1.5px] border-emerald bg-white" />
        <span className={cn(apsisText, 'top-2.5 font-semibold', dark ? 'text-on-dark' : 'text-emerald')}>
          {hud.rendezvous ? `${hud.rendezvous.targetName} · ${fmtRel(hud.rendezvous.range)}` : 'Target'}
        </span>
      </div>
      <div ref={labelRef('nodes')}className={cn(anchor, 'whitespace-nowrap text-xs font-medium', dark ? 'text-on-dark' : 'text-ink')}>
        Line of nodes
      </div>

      {/* data-compact (set by the scene when crowded) keeps the marker, drops the text. */}
      <div ref={labelRef('ap')} className={cn(anchor, 'group')}>
        <Marker />
        <span className={cn(apsisText, dark && 'text-on-dark')}>{apText}</span>
      </div>
      <div ref={labelRef('pe')} className={cn(anchor, 'group')}>
        <Marker />
        <span className={cn(apsisText, dark && 'text-on-dark')}>Pe {fmtKm(hud.peAlt)} km</span>
      </div>

      <div ref={labelRef('pad')} className={anchor}>
        <span
          className={cn(
            'absolute right-3 top-3 whitespace-nowrap text-right text-xs',
            // On the ground-track level the site sits on the bright globe: ink with a white halo, like the grid names.
            hud.pass ? 'font-semibold text-blue [text-shadow:0_0_3px_#fff,0_0_3px_#fff,0_0_1px_#fff]' : dark ? 'text-on-dark-muted' : 'text-muted',
          )}
        >
          {hud.pass ? `${hud.pass.siteName} · pass target` : hud.landing ? `${hud.site.name} pad · landing circle ${hud.landing.padRadius} m` : `${hud.site.name} pad`}
          {grid && <span className="block text-2xs">Grid {fmtMetres(grid * 10)} · dots {fmtMetres(grid)}</span>}
        </span>
      </div>

      <div ref={labelRef('ring')} className={anchor}>
        <span
          className={cn(
            'absolute -left-1/2 -top-1/2 size-full rounded-full border',
            orbitZoom ? 'animate-dot-pulse border-blue' : 'border-orange/50',
          )}
        />
      </div>
      <div ref={labelRef('rocket')} className={anchor}>
        {hud.voyage || hud.field || hud.lander ? (
          <Badge tone="outline">
            {vehicleName} · {awayText(hud)}
          </Badge>
        ) : (
          <Badge tone="outline">
            {hud.landing ? 'Stage 1' : vehicleName} · {hud.landing && hud.alt < 10_000 ? `${Math.round(Math.max(0, hud.alt)).toLocaleString('en-US')} m` : `${fmtKm(Math.max(0, hud.alt))} km`}
            {orbitZoom && (
              <span className="font-normal text-muted">
                {' '}
                · {fmtLat(hud.subLatDeg)} {fmtLon(hud.subLonDeg)}
              </span>
            )}
          </Badge>
        )}
      </div>
      {/* Attitude readout, keyed to the ring colours: pitch, yaw, roll, and the nose's compass heading. */}
      <div ref={labelRef('attitude')} className={anchor}>
        <div className="absolute left-0 top-0 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border border-line bg-white/90 px-2.5 py-0.5 text-2xs tabular-nums text-ink">
          <Angle colour="bg-orange" label="P" deg={hud.pitchDeg} />
          <Angle colour="bg-blue" label="Y" deg={hud.yawDeg} />
          <Angle colour="bg-[#059669]" label="R" deg={hud.rollDeg} />
          <span className="text-muted">
            HDG {hud.headingDeg === null ? '—' : `${String(Math.round(hud.headingDeg) % 360).padStart(3, '0')}°`}
          </span>
        </div>
      </div>
      <div ref={labelRef('ringN')} className={anchor}>
        <span className="absolute -left-1 -top-2 text-2xs font-semibold text-blue">N</span>
      </div>

      {/* Graticule: names of the major lines nearest the vehicle (text set by the scene). */}
      {GRID_LABELS.map((id) => (
        <div
          key={id}
          ref={labelRef(id)}
          className={cn(anchor, '-mt-[17px] ml-1.5 whitespace-nowrap text-2xs font-semibold tabular-nums text-ink/75 [text-shadow:0_0_3px_#fff,0_0_3px_#fff,0_0_1px_#fff]')}
        />
      ))}

      <div ref={labelRef('pip')} className={anchor}>
        <div
          className="absolute rounded-full border border-white/60 shadow-card"
          style={{ width: PIP.size, height: PIP.size, left: -PIP.size / 2, top: -PIP.size / 2 }}
        >
          <span className="absolute inset-x-0 bottom-4 text-center text-2xs text-muted">{pipCaption(hud)}</span>
        </div>
      </div>
    </div>
  )
}

/** A distance from the sim: m and km close in, thousands of km, then AU. */
function fmtAway(m: number): string {
  const a = Math.abs(m)
  if (a < 10_000) return `${Math.round(m).toLocaleString('en-US')} m`
  if (a < 1e9) return `${fmtKm(m)} km`
  return `${(m / AU_M).toFixed(3)} AU`
}

/** The craft pill away from the Earth Launch view: how far from what (Acts VI–X). */
function awayText(hud: FlightHud): string {
  // The label's first letter lowered only: a body's name keeps its capital (13.4: "above Jupiter").
  if (hud.field) return `${fmtAway(hud.field.distance.m)} ${hud.field.distance.label.charAt(0).toLowerCase()}${hud.field.distance.label.slice(1)}`
  if (hud.voyage) return `${fmtAway(Math.max(0, hud.alt))} above ${hud.voyage.bodyName}`
  return fmtAway(Math.max(0, hud.alt))
}

function fmtMetres(m: number): string {
  return m >= 1000 ? `${(m / 1000).toLocaleString('en-US')} km` : `${m} m`
}

function Angle({ colour, label, deg }: { colour: string; label: string; deg: number | null }) {
  return (
    <span className="flex items-center gap-1">
      <span className={cn('size-1.5 rounded-full', colour)} />
      {label} {deg === null ? '—' : `${deg.toFixed(1)}°`}
    </span>
  )
}

function Marker() {
  return <span className="absolute -left-1 -top-1 size-2 rounded-full border-[1.25px] border-ink bg-white" />
}

function pipCaption(hud: FlightHud): string {
  const pct = (f: number) => `${Math.round(f * 100)}%`
  if (hud.landing) {
    const l = hud.landing
    if (l.landed) return 'Stage 1 · on its legs'
    return l.burn ? `Stage 1 · ${l.burn} burn · ${l.engines} engines` : `Stage 1 · ${l.phase} · fuel ${pct(hud.stages.s1.fuel)}`
  }
  if (hud.entry) {
    const e = hud.entry
    if (e.splashed) return `${hud.payload.name} · on the water`
    if (hud.stages.kick.present && hud.stages.kick.status !== 'separated') return `Retro pack · ${pct(hud.stages.kick.fuel)}`
    const open = e.chutes.filter((c) => c.phase === 'open').map((c) => c.name.toLowerCase())
    return open.length ? `${hud.payload.name} · ${open.join(' + ')}` : e.inAir ? `${hud.payload.name} · q̇ ${(e.heatFlux / 1e3).toFixed(0)} kW/m²` : `${hud.payload.name} · coasting`
  }
  if (hud.payload.status === 'deployed') return `${hud.payload.name} · deployed`
  if (hud.stages.s1.status !== 'separated') return `Stage 1 · fuel ${pct(hud.stages.s1.fuel)}`
  if (hud.stages.s2.status === 'separated' && hud.stages.kick.present && hud.stages.kick.status !== 'separated') return `Kick motor · ${pct(hud.stages.kick.fuel)}`
  if (hud.stages.s2.status === 'separated' && hud.stages.sat.present) return `${hud.payload.name} · hydrazine ${pct(hud.stages.sat.fuel)}`
  // Stage 2 gone and nothing with fuel left: the payload flies alone.
  if (hud.stages.s2.status === 'separated') return `${hud.payload.name} · coasting`
  return `Stage 2 · fuel ${pct(hud.stages.s2.fuel)}`
}
