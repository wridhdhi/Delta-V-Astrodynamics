/** Mission elapsed time as "HH:MM:SS", with days in front past a day ("10d 07:43:51"). */
export function formatMET(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const d = Math.floor(s / 86400)
  const hh = Math.floor((s % 86400) / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d > 0 ? `${d}d ` : ''}${pad(hh)}:${pad(mm)}:${pad(ss)}`
}

/** Mass in tonnes: "246 t", "28.4 t", "1.8 t". */
export function fmtTonnes(kg: number): string {
  const t = kg / 1000
  return t >= 100 ? `${Math.round(t)} t` : `${(Math.round(t * 10) / 10).toString()} t`
}

/** toFixed without a minus sign on a value that rounds to zero ("−0.0" → "0.0"). */
export function fmtFixed(x: number, digits: number): string {
  const s = x.toFixed(digits)
  return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s
}

/** m/s → km/s number text, e.g. 9995 → "10.00". */
export function fmtKms(ms: number, digits = 2): string {
  return (ms / 1000).toFixed(digits)
}

/** Burn time as "7 m 13 s". */
export function fmtBurn(seconds: number): string {
  const s = Math.round(seconds)
  return `${Math.floor(s / 60)} m ${s % 60} s`
}

/** A long time span: "47 min", "17.6 h", "12.9 d". */
export function fmtSpan(seconds: number): string {
  if (seconds < 7200) return `${Math.round(seconds / 60)} min`
  if (seconds < 2 * 86400) return `${(seconds / 3600).toFixed(1)} h`
  return `${(seconds / 86400).toFixed(1)} d`
}

/** Countdown as "MM:SS" (or "H:MM:SS" past an hour). */
export function fmtClock(seconds: number): string {
  if (!Number.isFinite(seconds)) return '—'
  const s = Math.max(0, Math.round(seconds))
  const pad = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`
}

/** Metres → km text with sensible precision: "62.4", "118", "0.35". */
export function fmtKm(m: number): string {
  const km = m / 1000
  const a = Math.abs(km)
  if (a >= 1000) return Math.round(km).toLocaleString('en-US')
  if (a >= 100) return km.toFixed(0)
  if (a >= 1) return km.toFixed(1)
  return km.toFixed(2)
}

export function fmtPct(fraction: number, digits = 1): string {
  // Act XI · Pebble: a stack that could cross the rubble pile 70,000 times over; the digits say nothing past this.
  if (fraction >= 100) return '> 10,000%'
  return `${(fraction * 100).toFixed(digits)}%`
}

/** Latitude and longitude as "28.5° N", "45.0° W". */
export function fmtLat(deg: number): string {
  return `${Math.abs(deg).toFixed(1)}° ${deg >= 0 ? 'N' : 'S'}`
}

/** A small speed in m/s to 0.1, with no "−0.0" for a rounding-level negative. */
export function fmtSmallMs(ms: number): string {
  return (Math.abs(ms) < 0.05 ? 0 : ms).toFixed(1)
}

export function fmtLon(deg: number, digits = 1): string {
  return `${Math.abs(deg).toFixed(digits)}° ${deg >= 0 ? 'E' : 'W'}`
}

export function fmtStars(n: number): string {
  return '★'.repeat(n) + '☆'.repeat(Math.max(0, 3 - n))
}

/** Local clock time from hours: 5.8 → "05:48". */
export function fmtHour(hours: number): string {
  const m = Math.round((((hours % 24) + 24) % 24) * 60) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** Mission time as "T+28:35.4" (minutes past an hour keep counting: "T+75:02.0"). */
export function fmtMinSec(seconds: number, digits = 1): string {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  const rest = (s - m * 60).toFixed(digits).padStart(digits > 0 ? 3 + digits : 2, '0')
  return `T+${m}:${rest}`
}

/** "28:35", "28:35.4" or "28.6" (minutes) → seconds; NaN when unreadable. */
export function parseMinSec(text: string): number {
  const s = text.trim().replace(/^T\+/i, '')
  const m = /^(\d+):(\d{1,2}(?:\.\d*)?)$/.exec(s)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  return /^\d+(\.\d*)?$/.test(s) ? Number(s) * 60 : NaN
}