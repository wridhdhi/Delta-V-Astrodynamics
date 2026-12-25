/**
 * Act VII: why a lander flight failed, in words (spread into FAIL_TEXT in
 * mission.ts). The numbers themselves are in the Debrief.
 */
export type LanderFailReason = 'late-pdi' | 'parachute-only' | 'late-burn' | 'no-burn' | 'tipped' | 'hard-touchdown' | 'off-site' | 'battery' | 'no-orbit'

export const LANDER_FAIL_TEXT: Record<LanderFailReason, { title: string; text: string }> = {
  'late-pdi': {
    title: 'Lit too late to stop',
    text: 'Powered descent began too close to the site. Braking from orbital speed v over a ground range s needs a mean deceleration v²/2s; more than the engine gives at full throttle, and the craft reaches the ground still moving.',
  },
  'parachute-only': {
    title: 'The parachute was not enough',
    text: 'The lander rode the parachute to the ground. Terminal speed is v = √(2mg / ρC_dA): Mars air is about 1/60 of Earth’s, so even a 13 m canopy leaves tens of m/s. The engine must take the last few hundred metres.',
  },
  'late-burn': {
    title: 'Separated too low',
    text: 'The engine could not stop the fall in the height left. Stopping from v takes a height v² / 2(a − g), with a the engine’s acceleration at full thrust.',
  },
  'no-burn': {
    title: 'No braking burn',
    text: 'The descent engine never lit, so nothing slowed the fall to the surface.',
  },
  tipped: {
    title: 'Tipped over at touchdown',
    text: 'The legs met the ground with too much sideways speed or tilt for them to hold the craft upright.',
  },
  'hard-touchdown': {
    title: 'Hard touchdown',
    text: 'The craft hit the ground faster than its structure takes. Terminal speed under a canopy is v = √(2mg / ρC_dA): a bigger canopy comes down slower.',
  },
  'off-site': {
    title: 'Landed off the site',
    text: 'The lander is down, but too far from the landing site.',
  },
  battery: {
    title: 'Battery flat',
    text: 'The probe’s battery ran out before it reached the ground. A bigger canopy floats down slower: time is height over speed, and speed under a canopy scales as 1/√(area).',
  },
  'no-orbit': {
    title: 'No orbit',
    text: 'The ascent stage ran dry before the orbit reached the orbiter’s height.',
  },
}
