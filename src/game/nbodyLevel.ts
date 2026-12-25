/** Act X · Other Stars (stub: filled in M15). */
import type { FieldPreview, FieldSetup } from './fieldFlight'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'

export interface NBodySpec {
  kind: 'binary' | 'galaxy'
  departure?: { engineId: 'fusion'; fill: number }
}

export function validateNBody(_l: LevelMeta, _fail: (why: string) => never): void {}
export function nbodySetup(_l: LevelMeta, _p: FlightPlanChoice = {}): FieldSetup | null {
  return null
}
export function nbodyPreview(_level: LevelMeta, _plan: FlightPlanChoice = {}): FieldPreview | null {
  return null
}

export function nbodyNeed(_l: LevelMeta, _p: FlightPlanChoice = {}): Need | null {
  return null
}
