/**
 * Act XIII · Grand Tour (13.1–13.4). Every level starts mid-mission — in a
 * parking orbit, in orbit about a moon, on approach — with the payload and
 * the delivery the player picked in the builder, and flies its own guidance
 * through the session's field interface (fieldFlight.ts), as Acts IX–X do:
 *
 * - 13.1 Delivery Run (tourDelivery.ts): a dispenser's smallsats released
 *   one by one into phased slots (Act III phasing, Act V catch-up).
 *
 * Each level reads its knob from the Design view (FieldChoice.tour).
 */
import type { FieldPreview, FieldSetup } from './fieldFlight'
import type { VehicleConfig } from '@/sim/vehicle'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import { knobValue, type TourKnob } from './tourCommon'
import { deliveryNeed, deliveryPreview, deliverySetup, validateDelivery, type DeliverySpec, type SlotsGoal } from './tourDelivery'

export type TourSpec = DeliverySpec
export type TourGoal = SlotsGoal

export function validateTour(level: LevelMeta, fail: (why: string) => never): void {
  const s = level.tour
  if (!s || typeof s !== 'object') fail('an Act XIII level needs tour data')
  if (level.fluid !== 'full') fail('an Act XIII level flies the full fluid model')
  if (!level.build) fail('an Act XIII level has a build block')
  switch (s.kind) {
    case 'delivery':
      return validateDelivery(level, s, fail)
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
  }
}

export function tourNeed(level: LevelMeta, plan: FlightPlanChoice = {}): Need | null {
  const s = level.tour
  if (!s) return null
  switch (s.kind) {
    case 'delivery':
      return deliveryNeed(level, s, plan)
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
  }
}
