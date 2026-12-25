import { useId } from 'react'
import { Badge, type BadgeProps } from '@/components/ui/badge'
import type { TankHud } from '@/game/tankHud'
import { accent, neutral, text } from '@/styles/tokens'

/** SVG box and the tank's inside (px). The drawing is not to scale: a tall tank, squeezed. */
const W = 24
const H = 46
const IN = { x: 3, y: 3, w: 18, h: 40 }
const CX = IN.x + IN.w / 2
const BOTTOM = IN.y + IN.h
/** Steepest surface drawn (the sim's own limit is 45°). */
const MAX_SLOPE = 1.5
/** Shallowest liquid drawn, px, so a nearly empty tank still shows its last layer. */
const MIN_DEPTH = 1.5

/** Floating blobs: share of the liquid each holds, and where it sits around the liquid's centre (px). */
const BLOBS = [
  { share: 0.42, dx: -2.5, dy: -1.5 },
  { share: 0.26, dx: 3.5, dy: 3 },
  { share: 0.18, dx: -3.5, dy: 6.5 },
  { share: 0.14, dx: 3, dy: -7 },
] as const

export type TankBadge = { label: string } & Pick<BadgeProps, 'tone' | 'dot'>

/**
 * One liquid tank, cut open: the liquid's level and the tilt of its surface
 * when it sits on the bottom, a few blobs where it floats in free fall, and
 * the outlet at the bottom (red when the liquid does not cover it).
 */
export function TankCutaway({ tank, label, color, badge }: { tank: TankHud; label: string; color: string; badge: TankBadge | null }) {
  const clip = useId()
  const fill = Math.min(1, Math.max(0, Number.isFinite(tank.fill) ? tank.fill : 0))
  const tilt = Number.isFinite(tank.tiltDeg) ? tank.tiltDeg : 0
  const uncovered = tank.coverage < 1 || (!tank.settled && !tank.floating)
  const outlet = uncovered || badge?.tone === 'red' ? accent.red : text.ink

  let liquid: JSX.Element
  if (tank.floating) {
    // The same area of liquid, broken into drops round where its centre is.
    const area = fill * IN.w * IN.h
    const cy = BOTTOM - tank.centroid * IN.h
    liquid = (
      <g fill={color}>
        {BLOBS.map((b, i) => {
          const r = Math.max(0.8, Math.sqrt((b.share * area) / Math.PI))
          const y = Math.min(BOTTOM - r, Math.max(IN.y + r, cy + b.dy))
          return <circle key={i} cx={CX + b.dx} cy={y} r={r} />
        })}
      </g>
    )
  } else {
    // The column where the sim has it (on the bottom once settled, still falling toward it while it
    // settles), its surface a plane through the tank's axis tilted by the slosh, clipped to the tank.
    const lift = Math.max(0, tank.centroid - fill / 2) * IN.h
    const base = lift > 0.5 ? BOTTOM - lift : BOTTOM + 60
    // A last per cent still shows as a sliver.
    const level = BOTTOM - lift - (fill > 0 ? Math.max(MIN_DEPTH, fill * IN.h) : 0)
    const m = Math.max(-MAX_SLOPE, Math.min(MAX_SLOPE, Math.tan((tilt * Math.PI) / 180)))
    const y = (x: number) => level - (x - CX) * m
    const pts = `${-20},${base} ${W + 20},${base} ${W + 20},${y(W + 20)} ${-20},${y(-20)}`
    liquid = (
      <g>
        <polygon points={pts} fill={color} />
        {fill > 0 && <line x1={IN.x} y1={y(IN.x)} x2={IN.x + IN.w} y2={y(IN.x + IN.w)} stroke={text.ink} strokeOpacity={0.55} strokeWidth={0.8} />}
      </g>
    )
  }

  const pct = fill * 100
  const state = tank.floating
    ? 'Floating'
    : !tank.settled
      ? 'Settling'
      : `Tilt ${Math.abs(tilt).toFixed(1)}°${tank.coverage < 1 ? ` · outlet ${Math.round(tank.coverage * 100)}%` : ''}`

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2" aria-label={`${label} propellant`}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="shrink-0" aria-hidden>
        <defs>
          <clipPath id={clip}>
            <rect x={IN.x} y={IN.y} width={IN.w} height={IN.h} rx={4.5} />
          </clipPath>
        </defs>
        <rect x={1.5} y={1.5} width={W - 3} height={H - 4} rx={6} fill={neutral.fillSoft} stroke={neutral.stroke} strokeWidth={1} />
        <g clipPath={`url(#${clip})`} opacity={0.85}>
          {liquid}
        </g>
        <rect x={CX - 1.25} y={H - 2.5} width={2.5} height={2.5} fill={outlet} />
      </svg>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-xs text-muted">{label}</span>
        <span className="text-sm font-semibold leading-tight">
          {pct.toFixed(pct > 0 && pct < 10 ? 1 : 0)}
          <span className="text-xs font-medium text-muted">% of tank</span>
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted">
          <span className="truncate">{state}</span>
          {badge && (
            <Badge className="h-[18px] px-[7px]" tone={badge.tone} dot={badge.dot}>
              {badge.label}
            </Badge>
          )}
        </span>
      </div>
    </div>
  )
}
