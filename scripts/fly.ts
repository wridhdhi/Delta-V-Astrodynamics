/**
 * Headless flight: flies the default stack to orbit with the autopilot and
 * prints the event timeline and final orbit. Run: npm run fly
 */
import { flyToOrbit } from '../src/sim/headless'
import { DEG } from '../src/sim/constants'
import { needDeltaV } from '../src/sim/orbit'
import { deltaVBudget, liftoffTWR, stackFromSpec } from '../src/sim/vehicle'

const km = (m: number) => (m / 1000).toFixed(1).padStart(7)
const kms = (m: number) => (m / 1000).toFixed(3)
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(0).padStart(2, '0')}`

const turnExponent = process.argv[2] ? Number(process.argv[2]) : undefined
const { sim, outcome, samples } = flyToOrbit({ autopilot: turnExponent ? { turnExponent } : {} })

const budget = deltaVBudget(stackFromSpec(sim.spec))
const need = needDeltaV(200_000, sim.inclination, 1_800)
console.log('Vehicle')
console.log(`  liftoff mass ${(budget.mass / 1000).toFixed(1)} t   TWR ${liftoffTWR(sim.spec).toFixed(2)}   burn ${budget.burnTime.toFixed(0)} s`)
console.log(`  Δv boosters ${kms(budget.byStage.boosters.dv)}  S1 ${kms(budget.byStage.s1.dv)}  S2 ${kms(budget.byStage.s2.dv)}  total ${kms(budget.total)} km/s`)
console.log(`  need ${kms(need.total)} km/s = ${kms(need.orbit)} orbit + ${kms(need.losses)} losses − ${kms(need.spin)} spin`)

console.log('\nEvents (MET)')
for (const e of sim.state.events) {
  const extra = e.type === 'maxq' ? `  q ${(e.q / 1000).toFixed(1)} kPa` : ''
  console.log(`  ${mmss(e.met)}  ${e.type.padEnd(16)} alt ${km(e.alt)} km  v ${kms(e.speed)} km/s  m ${(e.mass / 1000).toFixed(1).padStart(6)} t${extra}`)
}

console.log('\nTrajectory (every 30 s)')
for (const s of samples.filter((_, i) => i % 3 === 0)) {
  const ap = Number.isFinite(s.apAlt) ? km(s.apAlt) : '    inf'
  console.log(`  ${mmss(s.t)}  alt ${km(s.alt)}  v ${kms(s.speed)}  Ap ${ap}  Pe ${km(s.peAlt)}  pitch ${(s.pitch / DEG).toFixed(1).padStart(5)}°`)
}

const el = sim.elements()
const L = sim.state.losses
const left = sim.remainingDeltaV().total
console.log(`\nOutcome: ${outcome}  (MET ${mmss(sim.met)})`)
console.log(`  Ap ${km(el.apAlt)} km  Pe ${km(el.peAlt)} km  e ${el.e.toFixed(5)}  period ${(el.period / 60).toFixed(1)} min`)
console.log(`  losses: gravity ${kms(L.gravity)}  drag ${kms(L.drag)}  steering ${kms(L.steering)}  = ${kms(L.gravity + L.drag + L.steering)} km/s`)
console.log(`  Δv spent ${kms(sim.state.dvSpent)} km/s, left ${kms(left)} km/s, margin ${((left / budget.total) * 100).toFixed(1)}% of total`)

const ok = outcome === 'orbit' && el.e < 0.01 && el.peAlt > 120_000
console.log(ok ? '\nPASS: stable orbit, e < 0.01, Pe > 120 km' : '\nFAIL')
process.exit(ok ? 0 : 1)
