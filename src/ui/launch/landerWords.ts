/** Act VII: the lander panels' words (the player's choice, the Debrief title and line), from HUD and flight numbers. */
import type { FlightHud } from '@/game/hud'
import type { LanderFlown } from '@/game/lander'
import type { LanderHud } from '@/game/landerHud'
import { formatMET } from '../format'

const kg = (x: number) => `${Math.round(x).toLocaleString('en-US')} kg`

/** The player's choice, in words, with its unit. */
export function choiceText(h: Pick<LanderHud, 'choiceKey' | 'choice'>): string {
  switch (h.choiceKey) {
    case 'pdiKm':
      return `PDI at ${Math.round(h.choice)} km to the site`
    case 'sepM':
      return h.choice > 0 ? `Backshell sep at ${Math.round(h.choice).toLocaleString('en-US')} m` : 'Ride the parachute down'
    case 'chuteM':
      return `Descent canopy ${h.choice.toFixed(1)} m`
    case 'liftoffS':
      return `Liftoff at T+${formatMET(h.choice)}`
  }
}

export function landerWinTitle(hud: FlightHud): string {
  const l = hud.lander!
  return l.goal.type === 'ascent' ? `Alongside ${l.target?.name ?? 'the orbiter'}` : `${l.craftName} is down on ${l.bodyName}`
}

export function landerWinText(hud: FlightHud, f: LanderFlown): string {
  const td = f.touchdown
  if (f.rangeM !== null && hud.lander?.goal.type === 'ascent') {
    return `Holding ${f.rangeM.toFixed(0)} m from ${hud.lander.target?.name ?? 'the orbiter'} at ${(f.relSpeed ?? 0).toFixed(2)} m/s, on ${kg(f.fuelUsedKg)} of ascent propellant (${Math.round(f.dvSpent)} m/s).`
  }
  return `Touchdown at ${td ? td.vertical.toFixed(2) : '—'} m/s down, ${td ? td.horizontal.toFixed(2) : '—'} m/s sideways${f.fuelUsedKg > 0 ? `, on ${kg(f.fuelUsedKg)} of propellant (${Math.round(f.dvSpent)} m/s)` : ''}${f.batteryPct !== null ? `, ${f.batteryPct.toFixed(0)}% of the battery` : ''}.`
}
