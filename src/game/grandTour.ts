/**
 * Act XIII · Grand Tour (13.1–13.4). Every level starts mid-mission — in a
 * parking orbit, in orbit about a moon, on approach — with the payload and
 * the delivery the player picked in the builder, and flies its own guidance
 * through the session's field interface (fieldFlight.ts), as Acts IX–X do:
 *
 * - 13.1 Delivery Run (tourDelivery.ts): a dispenser's smallsats released
 *   one by one into phased slots (Act III phasing, Act V catch-up).
 *
 * - 13.2 Fetch (tourFetch.ts): a rover to the Moon and the sample back up to
 *   the orbiter (Act VII lander + Act V rendezvous); a delivery that cannot
 *   land and lift off again fails for it.
 *
 * Each level reads its knob from the Design view (FieldChoice.tour).
 */
import type { FieldPreview, FieldSetup } from './fieldFlight'
import type { VehicleConfig } from '@/sim/vehicle'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import { deliveryOf } from './buildSpec'
import { knobValue, type TourKnob } from './tourCommon'
import { fetchNeed, fetchPreview, fetchSetup, validateFetch, type FetchGoal, type FetchSpec } from './tourFetch'
import { deliveryNeed, deliveryPreview, deliverySetup, validateDelivery, type DeliverySpec, type SlotsGoal } from './tourDelivery'

export type TourSpec = DeliverySpec | FetchSpec
export type TourGoal = SlotsGoal | FetchGoal

export function validateTour(level: LevelMeta, fail: (why: string) => never): void {
  const s = level.tour
  if (!s || typeof s !== 'object') fail('an Act XIII level needs tour data')
  if (level.fluid !== 'full') fail('an Act XIII level flies the full fluid model')
  if (!level.build) fail('an Act XIII level has a build block')
  switch (s.kind) {
    case 'delivery':
      return validateDelivery(level, s, fail)
    case 'fetch':
      return validateFetch(level, s, fail)
    default:
      fail(`unknown tour kind ${String((s as { kind?: unknown }).kind)}`)
  }
}

export function tourSetup(level: LevelMeta, plan: FlightPlanChoice = {}): FieldSetup | null {
  const s = level.tour
  if (!s) return null
  switch (s.kind) {
    case 'delivery':
      return deliverySetup(level, s, plan)
    case 'fetch':
      return fetchSetup(level, s, plan)
  }
}

/**
 * The Design-view plan; with the build the level flies (`flown`: levelConfig applied) it plans
 * for that build. No runtime import of levels.ts here: it loads the acts through fieldFlight.ts.
 */
export function tourPreview(level: LevelMeta, plan: FlightPlanChoice = {}, flown?: VehicleConfig): FieldPreview | null {
  const s = level.tour
  if (!s) return null
  switch (s.kind) {
    case 'delivery':
      return deliveryPreview(level, s, plan, flown?.dispenser?.count)
    case 'fetch':
      return fetchPreview(level, s, plan, flown ? deliveryOf(flown) : level.build?.deliveries[0])
  }
}

export function tourNeed(level: LevelMeta, plan: FlightPlanChoice = {}): Need | null {
  const s = level.tour
  if (!s) return null
  switch (s.kind) {
    case 'delivery':
      return deliveryNeed(level, s, plan)
    case 'fetch':
      return fetchNeed(level, s)
  }
}

/** The level's knob (Design view): its range, the value now, and how to say it. */
export function tourKnob(level: LevelMeta, plan: FlightPlanChoice = {}): { knob: TourKnob; value: number; label: string; aria: string; right: string } | null {
  const s = level.tour
  if (!s) return null
  const value = knobValue(s.choice, plan.tour)
  switch (s.kind) {
    case 'delivery':
      return { knob: s.choice, value, label: `${value} revolutions per slot`, aria: 'Revolutions per slot', right: 'on the phasing orbit' }
    case 'fetch':
      return { knob: s.choice, value, label: `PDI ${value} km out`, aria: 'PDI range', right: 'ground range to the site' }
  }
}
