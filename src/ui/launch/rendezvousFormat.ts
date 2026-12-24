/** Distance with a unit that keeps three figures. */
export const fmtRel = (m: number) => {
  const a = Math.abs(m)
  const sign = m < 0 ? '−' : ''
  if (a < 10) return `${sign}${a.toFixed(2)} m`
  if (a < 10_000) return `${sign}${Math.round(a).toLocaleString('en-US')} m`
  return `${sign}${(a / 1000).toFixed(a < 100_000 ? 1 : 0)} km`
}
