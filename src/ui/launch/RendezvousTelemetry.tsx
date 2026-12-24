import type { FlightHud } from '@/game/hud'
import { cn } from '@/lib/utils'
import { fmtRel } from './rendezvousFormat'


const PW = 288, PH = 150

/**
 * Act V telemetry, in the target's own frame (LVLH / Hill): R-bar up, V-bar
 * along the orbit, H-bar across it. A plot of the chaser's path in the
 * V-bar–R-bar plane with the hold point; on 5.3 the filter's estimate of the
 * target and its 1σ ellipse; on 5.4 the port gap.
 */
export function RendezvousTelemetry({ hud }: { hud: FlightHud }) {
  const rv = hud.rendezvous!
  const r = rv.rel.r, v = rv.rel.v
  const nav = rv.nav
  const d = rv.dock
  return (
    <section className="flex h-[400px] flex-col gap-3 p-4" aria-label="Telemetry">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-semibold">Telemetry · {rv.targetName} frame</h2>
        <span className="text-xs text-muted">LVLH · x up, y along track</span>
      </div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-2">
        <Cell label="V-bar y (ahead)" value={fmtRel(r[1])} sub={`${v[1] >= 0 ? '+' : '−'}${Math.abs(v[1]).toFixed(3)} m/s`} />
        <Cell label="R-bar x (up)" value={fmtRel(r[0])} sub={`${v[0] >= 0 ? '+' : '−'}${Math.abs(v[0]).toFixed(3)} m/s`} />
        <Cell label="H-bar z (left)" value={fmtRel(r[2])} sub={`${v[2] >= 0 ? '+' : '−'}${Math.abs(v[2]).toFixed(3)} m/s`} />
      </div>
      <RelPlot hud={hud} />
      <div className="grid grid-cols-3 gap-x-3 text-xs">
        <span className="hud-label">RCS duty x · y · z</span>
        <span className="hud-label">{nav ? 'Filter σ pos · vel' : d ? 'Port gap · offset' : 'Hold point'}</span>
        <span className="hud-label">{nav ? 'Estimate error' : d ? 'Tilt' : 'Phase'}</span>
        <span className={cn(rv.burning || rv.duty.some((x) => x !== 0) ? 'font-semibold text-orange' : 'text-muted')}>
          {rv.duty.map((x) => `${Math.round(x * 100)}%`).join(' · ')}
        </span>
        <span>
          {nav
            ? `${nav.sigmaPos.toFixed(1)} m · ${(nav.sigmaVel * 100).toFixed(1)} cm/s`
            : d
              ? `${fmtRel(Math.max(0, d.gap))} · ${(d.lateral * 100).toFixed(1)} cm`
              : `${fmtRel(rv.hold[1])} on V-bar`}
        </span>
        <span>{nav ? (hud.result ? `${nav.errorPos.toFixed(1)} m (truth)` : 'hidden until the debrief') : d ? `${d.angleDeg.toFixed(2)}°` : `${rv.phaseDeg.toFixed(3)}°`}</span>
      </div>
    </section>
  )
}

function Cell({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="flex flex-col gap-[3px]">
      <span className="hud-label">{label}</span>
      <span className="text-lg font-semibold leading-tight">{value}</span>
      <span className="text-xs text-muted">{sub}</span>
    </div>
  )
}

/** The chaser's path in the V-bar (across) × R-bar (up) plane, target at the origin; scaled to fit. */
function RelPlot({ hud }: { hud: FlightHud }) {
  const rv = hud.rendezvous!
  const pts = rv.track
  const cur = rv.rel.r
  let ext = Math.max(50, Math.abs(rv.hold[1]) * 1.2)
  for (const p of [...pts.slice(-240), cur]) ext = Math.max(ext, Math.abs(p[1]) * 1.1, Math.abs(p[0]) * 2.4)
  const k = (PW / 2 - 8) / ext
  // V-bar to the right (ahead of the target), R-bar up.
  const X = (y: number) => PW / 2 + y * k
  const Y = (x: number) => PH / 2 - x * k
  const path = pts
    .slice(-240)
    .map((p, i) => `${i ? 'L' : 'M'}${X(p[1]).toFixed(1)},${Y(p[0]).toFixed(1)}`)
    .join(' ')
  const nav = rv.nav
  // The filter's target estimate, relative to the true target (chaser − estimated relative position).
  const est = nav ? ([cur[0] - nav.estRel.r[0], cur[1] - nav.estRel.r[1]] as const) : null
  const scaleText = ext >= 2000 ? `${(ext / 1000).toFixed(1)} km` : `${Math.round(ext)} m`
  return (
    <svg viewBox={`0 0 ${PW} ${PH}`} className="h-auto w-full rounded-md border border-line bg-white/60" role="img" aria-label="Relative path in the target frame">
      <line x1={0} x2={PW} y1={PH / 2} y2={PH / 2} stroke="#E4E4E0" />
      <line x1={PW / 2} x2={PW / 2} y1={0} y2={PH} stroke="#E4E4E0" />
      <text x={PW - 4} y={PH / 2 - 4} fontSize={10} textAnchor="end" fill="#8A8A85">
        V-bar · {scaleText}
      </text>
      <text x={PW / 2 + 4} y={11} fontSize={10} fill="#8A8A85">
        R-bar
      </text>
      <path d={path} fill="none" stroke="#1C6FD1" strokeWidth={1.5} />
      {rv.mode !== 'dock' && (
        <g stroke="#2F9E44" strokeWidth={1.5}>
          <line x1={X(rv.hold[1]) - 4} x2={X(rv.hold[1]) + 4} y1={Y(rv.hold[0]) - 4} y2={Y(rv.hold[0]) + 4} />
          <line x1={X(rv.hold[1]) - 4} x2={X(rv.hold[1]) + 4} y1={Y(rv.hold[0]) + 4} y2={Y(rv.hold[0]) - 4} />
        </g>
      )}
      <rect x={X(0) - 4} y={Y(0) - 3} width={8} height={6} fill="#111" />
      {nav && est && nav.count > 0 && (
        <ellipse
          cx={X(est[1])}
          cy={Y(est[0])}
          rx={Math.max(1.5, nav.ellipse.minor * k * 3)}
          ry={Math.max(1.5, nav.ellipse.major * k * 3)}
          transform={`rotate(${(nav.ellipse.angle * 180) / Math.PI} ${X(est[1])} ${Y(est[0])})`}
          fill="#E8590C22"
          stroke="#E8590C"
        />
      )}
      <circle cx={X(cur[1])} cy={Y(cur[0])} r={3.5} fill="#E8590C" />
      {nav && (
        <text x={4} y={PH - 6} fontSize={10} fill="#8A8A85">
          3σ estimate of {rv.targetName}: {(nav.ellipse.major * 3).toFixed(1)} × {(nav.ellipse.minor * 3).toFixed(1)} m
        </text>
      )}
    </svg>
  )
}
