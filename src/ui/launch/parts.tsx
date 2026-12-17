import { cn } from '@/lib/utils'
import { accent, text } from '@/styles/tokens'

const FILL = {
  ink: 'bg-ink',
  orange: 'bg-orange',
  blue: 'bg-blue',
  emerald: 'bg-emerald',
  red: 'bg-red',
} as const

/** Hairline track with a 3 px fill (mockup progress lines). */
export function ProgressLine({
  value,
  tone = 'ink',
  tick,
  className,
}: {
  /** 0..1 */
  value: number
  tone?: keyof typeof FILL
  /** Draw a limit tick at this fraction. */
  tick?: number
  className?: string
}) {
  const w = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))
  return (
    <div className={cn('relative h-px bg-line', className)}>
      {w > 0 && <div className={cn('absolute left-0 top-[-1px] h-[3px]', FILL[tone])} style={{ width: `${w * 100}%` }} />}
      {tick !== undefined && <div className="absolute top-[-4px] h-[9px] w-px bg-ink" style={{ left: `${tick * 100}%` }} />}
    </div>
  )
}

const SW = 130
const SH = 18

/**
 * 130×18 sparkline of the last 60 s. Optional dashed target line (blue) and a
 * dot on the maximum (Max-Q). Gaps (NaN) carry the last value.
 */
export function Sparkline({ values, target, markMax }: { values: number[]; target?: number; markMax?: boolean }) {
  const clean: number[] = []
  let last = NaN
  for (const v of values) {
    if (Number.isFinite(v)) last = v
    if (Number.isFinite(last)) clean.push(last)
  }
  if (clean.length < 2) {
    return (
      <svg width={SW} height={SH} viewBox={`0 0 ${SW} ${SH}`} aria-hidden>
        <line x1={0} y1={SH - 1} x2={SW} y2={SH - 1} stroke="#E5E7EB" strokeWidth={1} />
      </svg>
    )
  }
  let lo = Math.min(...clean)
  let hi = Math.max(...clean)
  const showTarget = target !== undefined && Number.isFinite(target)
  if (showTarget) {
    lo = Math.min(lo, target)
    hi = Math.max(hi, target)
  }
  if (hi - lo < 1e-9) {
    hi += 1
    lo -= 1
  }
  const x = (i: number) => (i / (clean.length - 1)) * SW
  const y = (v: number) => SH - 1 - ((v - lo) / (hi - lo)) * (SH - 3)
  const pts = clean.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  let maxI = 0
  clean.forEach((v, i) => {
    if (v > clean[maxI]!) maxI = i
  })
  return (
    <svg width={SW} height={SH} viewBox={`0 0 ${SW} ${SH}`} aria-hidden className="overflow-visible">
      {showTarget && (
        <line x1={0} y1={y(target)} x2={SW} y2={y(target)} stroke={accent.blue} strokeWidth={1} strokeDasharray="2 3" />
      )}
      <polyline points={pts} fill="none" stroke={text.ink} strokeWidth={1} />
      {markMax && maxI > 0 && maxI < clean.length - 1 && <circle cx={x(maxI)} cy={y(clean[maxI]!)} r={1.8} fill={text.ink} />}
    </svg>
  )
}
