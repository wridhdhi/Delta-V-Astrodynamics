# Acts VIII–X · Real Orbits, Three Bodies, Other Stars — plan

Acts I–VII fly two-body gravity (plus air near the ground). Acts VIII–X take
it away one assumption at a time: the planet is not a sphere and its air does
not end (VIII), the Moon pulls too (IX), and there may be more than one sun or
a much deeper well (X). This plan covers levels 8.1–10.3. The pure math is
already built and tested:

| Module | What it gives the levels |
|---|---|
| `src/sim/perturbations.ts` | J₂ acceleration and secular rates (Ω̇, ω̇, Ṁ), sun-synchronous and critical inclinations, Molniya design, thermosphere with solar activity (F10.7, Ap), drag, averaged-element lifetime, drag sail, 25-year rule, J₂ rails step |
| `src/sim/cr3bp.ts` | Rotating-frame CR3BP, Jacobi constant, Lagrange points, zero-velocity curves (marching squares), rotating ↔ inertial frames, Lyapunov and halo differential correction with the STM, stability index, Hohmann and low-energy (Sun-perturbed, WSB) lunar transfers, Moon and Sun hooks for the inertial sim |
| `src/sim/nbody.ts` | N bodies + test particles on an adaptive integrator, energy and momentum diagnostics, binary Kepler motion, circumbinary stability scan, Holman–Wiegert fits |
| `src/sim/heavyWorld.ts` | Rocky-world body data from the Zeng et al. (2016) mass–radius relation, the heavy booster, a planar ascent model flying vehicle.ts stacks |
| `src/sim/dopri.ts` | Dormand–Prince 5(4) adaptive integrator with event location (shared) |

Every number below comes from one of these modules and is asserted by the
test named after it (file › test). μ⊕ = 398,600.4418 km³/s², R⊕ = 6,378.137 km,
J₂ = 1.0826267 × 10⁻³ (EGM2008), Earth–Moon μ = 0.012150585, L = 384,400 km.

## Corrections to the campaign plan

- **Sun-sync at 600 km is 97.79°, not 97.4°.** 97.40° is the 500 km value
  (perturbations.test.ts › sun-synchronous inclination). Checked against
  Landsat 8 (705 km, 98.2°) and Sentinel-1 (693 km, 98.18°) within 0.05°.
- **A 2.5 g world cannot be left with the Kestrel core.** An Earth-composition
  2.5 g planet is 7.4 M⊕ and 1.72 R⊕, with 16.3 km/s circular speed at 100 km
  (heavyWorld.test.ts › a 2.5 g Earth-like world…). With six heavy boosters the
  stack lifts off (TWR 1.30) and still falls back, with hydrolox and even with
  the fusion stage (› at 2.5 g nothing on the Kestrel core reaches orbit): every
  stage, not only the first, needs thrust above the local weight. 10.1 uses a
  1.4 g world instead, where the plan's claim holds exactly (below). The 2.5 g
  world stays in the data as the cautionary case (Hippke 2018, arXiv:1804.04727).
- **"Ballistic capture" needs the Sun.** In the Earth–Moon CR3BP alone a
  tangential TLI that just opens the L1 gate (C = C(L1), 3.090 km/s) reaches
  apogee near 268,000 km and never gets to the neck: angular momentum about
  Earth is nearly conserved. The low-energy transfer of 9.3 runs in the
  bicircular Sun–Earth–Moon model (cr3bp.ts › sunModel, bicircularDerivs).

## VIII · Real Orbits

### 8.1 Sun-Sync — J₂ node drift
- **Teaches:** Earth's equatorial bulge turns the orbit plane: Ω̇ = −(3/2) n J₂ (R/p)² cos i. Retrograde orbits (i > 90°) turn east; at the right i they turn 0.9856°/day, once a year, so the plane keeps its angle to the Sun.
- **Start:** 600 km circular, i = 97.0°, from the Act II upper stage (Stage 2 residual fill set by the level, as in 3.x), node at 10:30 local time.
- **Planner (Design view):** an inclination slider (95–100°) with the node rate it gives, in °/day and in minutes of local time per year, and a year-long dial of the orbit plane against the Sun direction.
- **The choice:** the target i. The burn is a plane change at a node (Act III's 3.3 skills), Δv = 2v sin(Δi/2): 0.79° costs 104 m/s at 7.56 km/s.
- **Goal:** circular 600 ± 10 km, e < 0.002, node rate within 0.01°/day of 0.9856 (i within ±0.08°).
- **★★:** within 0.05° of 97.79° (2.3°/year of local-time drift, 9 min/year).
- **★★★:** within 0.02° and Δv within 5% of the ideal plane change.
- **HUD:** i, Ω̇ (°/day) from `j2SecularRates`, the local time of the node (LTAN) and its drift per year; a Sun-direction arrow in the orbit view.
- **Failure modes:** wrong sign (prograde i turns the plane west: at 28.5° and 600 km, −6.39°/day); burning off the node (changes Ω and i together); leaving e high.
- **Numbers:** 97.79° at 600 km (› sun-synchronous inclination); 0.05° error → 0.0063°/day, 2.30°/year (› 8.1 tolerance); direct integration with the J₂ hook reproduces Ω̇ within 0.5% (› direct integration… sun-sync orbit).
- **Needs:** J₂ in the integrator (`j2Perturbation` on the body hook, Earth's J₂ from the body record) and secular rates on rails (`advanceMeanElementsJ2`), so a warped year shows the plane turning.

### 8.2 Molniya — the critical inclination
- **Teaches:** J₂ also turns the line of apsides: ω̇ = (3/4) n J₂ (R/p)² (5 cos²i − 1). At 63.43° it stops, so a 12 h orbit can keep its apogee over the north for years.
- **Start:** 600 km circular at 62.0° (a launch from a high-latitude site).
- **Planner:** inclination and apogee sliders. The planner shows the period (target 717.97 min, half a sidereal day), the apogee drift in °/year, and a 5-year ground track: the apogee loop walks off the target region unless i is right.
- **The choice:** the inclination fix to fold into the apogee-raising burn (a combined burn, as in 3.3), and the apogee height for the 12 h period.
- **Goal:** a = 26,562 ± 20 km (period ±0.5 min), perigee 600 ± 50 km, ω = 270 ± 2°, apogee drift ≤ 1°/year.
- **★★:** drift ≤ 0.42°/year (|Δi| ≤ 0.1°). **★★★:** ≤ 0.2°/year (|Δi| ≤ 0.048°): apogee within 1° for 5 years.
- **HUD:** a, e, ω, ω̇ (°/year), the apogee's sub-satellite latitude and longitude.
- **Failure modes:** a wrong period (the ground track drifts daily); i off (apogee drifts: 6.5°/year at 1.6° off, 65°); ω not 270° (apogee over the wrong hemisphere).
- **Numbers:** a = 26,561.8 km, e = 0.7373, apogee 39,767 km for a 600 km perigee (› Molniya…); ω̇ = 0 at 63.4349° and changes sign (› critical inclination); 0.048° → −0.198°/year, 1.6° → −6.48°/year (› 8.2 tolerance); Ω̇ = −0.1451°/day at the design; ω̇ matches direct integration at 50° within 3% and stays < 0.002°/day at 63.43° (› direct integration… Molniya-shaped orbit).
- **Needs:** as 8.1. The ground-track view needs J₂ in the rails warp to show 5 years.

### 8.3 Decay — drag, the Sun, the sail
- **Teaches:** the thermosphere breathes with the 11-year solar cycle: density at 750 km is ~30× higher at solar maximum. Lifetime is uncertain by that much; the 25-year rule (IADC guidelines §5.3.2) is met by design margin, not by luck.
- **Start:** a 150 kg, 1 m² satellite at the end of its mission, 750 km sun-synchronous (98.39°), no propellant (it has failed). A 10 m², 20 kg drag sail is stowed.
- **Planner:** a decay plot over 200 years for solar minimum, maximum and the cycle started at minimum or maximum (`orbitLifetime` samples), with the 25-year line. Toggling the sail redraws it.
- **The choice:** deploy the sail or not, and read the spread: the planner shows that the answer depends on the Sun, so the goal is set on the solar cycle, not on one activity level.
- **Goal:** predicted re-entry within 25 years under the solar cycle from either phase.
- **★★:** re-entry within 25 years under both cycle phases. **★★★:** the player also answers the planner's question "from how high would the sail still meet 25 years?" within 25 km of the computed 812 km.
- **HUD:** altitude, F10.7 and Ap (from the solar-cycle model), density, ballistic coefficient C_d A/m, predicted lifetime with its min–max spread, the years-per-second warp counter.
- **Failure modes:** no sail (110 years); counting on solar maximum (4.6 years at a constant maximum, 103 at a constant minimum with the sail).
- **Numbers (› a 150 kg, 1 m² satellite at 750 km…):** bare 111.1 years (cycle from minimum) / 110.5 (from maximum); with the sail B rises ×9.7 (0.0147 → 0.142 m²/kg, › the drag sail multiplies…) and the lifetime falls to 11.3 / 11.3 years; constant maximum 4.55, constant minimum 103.5. The 25-year ceiling is 633 km bare, 812 km with the sail (› the 25-year ceiling). A powered alternative for comparison: lowering perigee to 550 km costs 53.4 m/s and gives 23.8 years (› without a sail…). The averaged model agrees with a closed form within 0.5% and with a full Cartesian drag integration within 3% (› matches the closed-form lifetime…, › matches a direct Cartesian drag integration…). Density vs the independent IPS model within ×2 over 200–500 km; solar max/min ratio ×5.5 at 400 km, ×16 at 600, ×37 at 800 (› thermosphere).
- **Needs:** a "decades" warp mode that runs the averaged model (`orbitLifetime`, 1–40 ms for a century) instead of RK4; drag in the flight integrator with `dragPerturbation` (the sim's own exponential air stops at 140 km; above it the thermosphere takes over); the solar cycle as level data.

## IX · Three Bodies

### 9.1 L1 — the energy gate
- **Teaches:** in the Earth–Moon rotating frame energy is replaced by the Jacobi constant C = 2U − v². Zero-velocity curves fence the craft in; they open at L1 when C < 3.1883, at L2 when C < 3.1722.
- **Start:** 200 km circular LEO, hydrolox upper stage.
- **Planner:** a TLI Δv slider; the rotating-frame view draws the zero-velocity curves for the C it gives (`zeroVelocityCurves`, 300×300 grid) and shades the forbidden region.
- **The choice:** the smallest TLI that opens the gate, then the arrival at L1 at low speed.
- **Goal:** reach within 5,000 km of L1 with rotating-frame speed < 50 m/s.
- **★★:** TLI within 5 m/s of 3.090 km/s for the gate (the Jacobi lesson). **★★★:** total Δv within 10% of the planner's best L1 arrival.
- **HUD:** C (from the inertial state, `jacobiFromInertial`), C(L1), C(L2), the rotating-frame speed, distance to L1.
- **Failure modes:** TLI below 3.0900 km/s: the gate stays shut and the craft falls back (it cannot cross the curve whatever it does); too much: it overshoots past the Moon.
- **Numbers:** L1 at x = 0.836915 (326,390 km from Earth, 58,000 km short of the Moon), L2 at 1.155682 (64,520 km beyond) (› Lagrange points); C(L1…L4) = 3.1883, 3.1722, 3.0121, 2.9880 (› Jacobi constants); TLI to open L1 3.0900 km/s, L2 0.8 m/s more, L4 3.0997 (› TLI from 200 km to open…). The rotating speed comes from the 9.1 arrival burn; its value needs the integration mode below and is computed when the level is built.
- **Needs:** the Moon in the integrator (`moonPerturbation`), the three-body coast mode, the rotating-frame view.

### 9.2 Halo L2 — station keeping on an unstable orbit
- **Teaches:** periodic orbits exist around L2, but they are unstable: an error grows ×1,163 per 14.8-day revolution (e-folding in 2.1 days). Real L2 missions trim every few days with centimetres per second.
- **Start:** on the Az = 9,000 km northern L2 halo (state from `haloOrbit`, converted with `rotatingToInertial`), with a 0.1 m/s insertion error.
- **Planner:** a trim scheduler: interval (1–7 days) and the target point; it shows the predicted drift for the chosen interval (from the monodromy's λ).
- **The choice:** how often to trim. Rare trims grow exponentially; frequent ones cost little each.
- **Goal:** stay within 1,000 km of the reference halo for 60 days (four revolutions).
- **★★:** total trim Δv < 5 m/s. **★★★:** < 1 m/s.
- **HUD:** deviation from the reference (km, m/s), time since the last trim, the e-folding time, Jacobi constant.
- **Failure modes:** no trims (the 0.1 m/s error grows ×1,163 in one revolution and the craft leaves toward the Moon or deep space); trimming against the wrong direction (the stable manifold direction does nothing).
- **Numbers (› L2 halo with Az = 9,000 km…):** period 14.81 days, C = 3.1497, stability index ν = 581.5, λ_max = 1,163, periodic to 10⁻⁹ after one revolution; det Φ = 1 and reciprocal eigenvalues verified; e-folding T/ln λ = 2.1 days (› an unstable halo departs). L1 halo of the same Az: 11.93 days, ν = 1,089 (› L1 halo…). Richardson's third-order guess lands within 0.5% of the corrected orbit, which converges in ≤ 6 iterations.
- **Needs:** the three-body coast mode (adaptive), the rotating-frame view with the reference halo drawn, small RCS trims (Act V quads).

### 9.3 Ballistic Capture — the long way to the Moon
- **Teaches:** a Hohmann transfer arrives at the Moon on a hyperbola and brakes 0.82 km/s. A weak-stability-boundary transfer loops out to 1.36 million km, where the Sun's tide raises the perigee to the Moon's orbit, and arrives almost captured (e = 0.98): cheaper, but 78 days instead of 5.
- **Start:** 200 km LEO; hydrolox upper stage (Act IX hardware: none new).
- **Planner:** two cards side by side: Hohmann (`hohmannLunarTransfer`) and the low-energy arc (`lowEnergyLunarTransfer`, the Sun's phase from the level date), each with TLI, LOI, total and time of flight; a launch-date slider moves the Sun phase.
- **The choice:** fuel against time. The level gives a propellant load that covers the WSB budget plus margin but not the Hohmann (see ★).
- **Goal:** circular lunar orbit 100 ± 20 km, e < 0.05, within 100 days.
- **★★:** the low-energy route flown. **★★★:** total Δv within 2% of the planner's 3.861 km/s.
- **HUD:** distance from Earth, the Sun direction, Moon-centred eccentricity (it drops below 1 before the LOI), C as a diagnostic (not conserved with the Sun).
- **Failure modes:** a late TLI (the Sun phase moves on: the arc misses the Moon); braking too early.
- **Numbers:** Hohmann 3.131 + 0.822 = 3.953 km/s, 4.98 days (› Hohmann TLI + LOI…); WSB 3.196 + 0.665 = 3.861 km/s, 78.2 days, 93 m/s cheaper, apogee 1.36 million km, e = 0.98 at the Moon; its TLI equals the two-body burn to that apogee within 5 m/s (› low-energy (WSB) transfer…); the departure state, flown forward in the rotating frame and separately in Earth-centred SI with `moonPerturbation` + `sunPerturbation`, arrives at 100 km (› flying the departure state…, › the WSB arc in the main sim frame). Sun model: 328,900.55 Earth–Moon masses at 389.17 L, turning at −0.9253 (a 29.49-day synodic month) (› the Sun in the bicircular model…).
- **Needs:** the Sun hook in the integrator for this level, the three-body coast mode over ~80 days, a launch-date control.

## X · Other Stars

### 10.1 Heavy World — thrust, not just Δv
- **Teaches:** the rocket equation sets Δv, but in a deep well thrust matters first: TWR < 1 does not leave the pad, and an upper stage weaker than local gravity falls back however much Δv it has.
- **World "Gravis":** 1.4 g, Earth-like composition: 2.10 M⊕, 1.224 R⊕ (7,804 km), 6.29 g/cm³, 10.29 km/s circular at 100 km, 24 h day, Earth surface air with scale height 5.14 km (7.2 km / 1.4), air top 100 km (› Gravis (1.4 g, Earth-like)…). Inside the Zeng et al. (2016) fit (1–8 M⊕, CMF 0–0.4).
- **Hardware:** heavy boosters: 46.2 t of solid each, 8.2 t casing, 2.59 MN vacuum (47 s burn), Isp 250/270 s.
- **Start:** on the pad at the equator.
- **Planner:** the stack builder with booster type and count, Stage 2 engine and the liftoff TWR at local g; an ascent preview (the planar ascent model `bestAscent`) that shows reach or the speed fraction where it falls short.
- **The choice:** the stack. The default stack is the trap.
- **Goal:** orbit with periapsis above 100 km.
- **★★:** orbit on the base core with six heavies. **★★★:** orbit with ≥ 2 t of Stage 2 propellant left (it needs the hydrolox Stage 2).
- **HUD:** local g, TWR, the losses (gravity, drag) as they grow, v / v_circ.
- **Numbers (› 10.1 Heavy World…):**
  - Base stack: TWR 0.989: it does not leave the pad.
  - Four standard boosters: TWR 1.10; runs dry at 0.84 of circular speed.
  - Six heavies on the base core (kerolox vac Stage 2): ideal Δv 11.40 km/s by vehicle.ts's `deltaVBudget` (base stack 9.995), 518 t, TWR 2.33; orbit 122 × 241 km with 106 kg left (kick 17°). Losses 952 m/s gravity, 134 m/s drag.
  - Six heavies with hydrolox Stage 2: 127 × 189 km, 2,322 kg left.
  - Six heavies with the nuclear Stage 2 (Isp 900 s, 110 kN): 17.97 km/s ideal, and it falls back: 110 kN on 36 t is 0.22 of local weight.
  - The ascent model flies the default stack to Earth orbit with ≈ 1.1 km/s of losses (› the ascent model).
- **Needs:** the body abstraction's surface gravity and air per body (Act VII), the heavy booster part (boosterCount 6 or a separate heavy-booster slot in VehicleConfig: a vehicle.ts change for the integration wave), launch from another body's pad.

### 10.2 Two Suns — circumbinary stability
- **Teaches:** around a binary only orbits beyond about 2–4 binary separations survive (Holman & Wiegert 1999: a_c = 1.60 + 5.10e − 2.22e² + 4.12μ − 4.27eμ − 5.09μ² + 4.61e²μ²). Inside, the binary's kicks eject or swallow the planet.
- **System:** Kepler-16 (Doyle et al. 2011): stars 0.6897 and 0.20255 M☉ (μ = 0.227), a_bin = 0.22431 AU, e = 0.1594, period 41.08 days. Kepler-16b at 0.7048 AU, 9% beyond the critical 0.645 AU (› Kepler-16b orbits 9% beyond…).
- **Start:** a probe arriving on a hyperbola; full n-body gravity (two stars, the planet optional).
- **Planner:** a capture-radius slider drawing the HW critical ring and a 300-period preview of the chosen orbit (`circumbinaryStability` for one radius, < 1 s).
- **The choice:** where to capture. Close in is cheap to reach, but unstable.
- **Goal:** a bound orbit that survives 300 binary periods (34 years) in the preview, then 5 periods flown.
- **★★:** beyond the HW line. **★★★:** within 10% outside it (the cheapest stable orbit).
- **HUD:** distance to the barycentre in a_bin, the HW ring, osculating e and a about the barycentre, a stability flag from the preview.
- **Numbers:** fit 2.39 a_b for equal stars on a circle, 3.18 at e = 0.3 (› the P-type fit); a direct scan reproduces it within 5% at both (› a direct scan reproduces…); Kepler-16b survives at 3.14 a_b and 2.4 a_b does not (› Kepler-16b survives…). An exploration run (31 radii, 300 periods; not asserted) gave critical radii 0.1–0.24 a_b inside the fit for μ 0.3–0.5 (HW used 10⁴ periods), and 0.24 outside at μ = 0.1 where HW report unstable islands.
- **Needs:** the n-body mode (stars as massive bodies, the craft as a test particle), a heliocentric-style view centred on the barycentre.

### 10.3 Open Galaxy — sandbox with the fusion drive
- **Teaches:** nothing new: every tool at once. The fusion drive (Isp 20,000 s, 500 kN, 8 t: fiction, flagged as such in parts.ts) makes Δv almost free, so the limits become thrust and time.
- **Start:** a choice of systems: Earth–Moon, Gravis, Kepler-16, and a custom system editor (masses, orbits) on the n-body mode.
- **Goal:** none (sandbox). Achievements instead: orbit Gravis 2.5 g (impossible on the Kestrel core: › at 2.5 g nothing…), a halo around a Kepler-16 L-point analogue, a figure-eight three-body choreography (› the figure-eight…).
- **HUD:** energy and momentum drift of the n-body integrator as a trust meter (`totalEnergy`, `angularMomentum`).
- **Numbers:** with the fusion Stage 2 on Gravis 1.4 g: more than 25 t of its 28.4 t left in orbit (27.1 t on the best kick; heavyWorld.test.ts › the fusion drive…); on 2.5 g it still falls back.
- **Needs:** n-body mode with spawnable bodies, the custom-body record of the body abstraction.

## How these levels run inside the sim

The flight sim is inertial, Earth-centred, SI, RK4 at 0.02 s, with Kepler
rails above the air. The new physics enters through the body abstraction's
perturbation hook `(r, v, t, out) => void` (each hook adds its acceleration):

| Level | Hooks | Warp |
|---|---|---|
| 8.1, 8.2 | `j2Perturbation(μ, R, J₂)` | rails + `advanceMeanElementsJ2` (Ω, ω, M linear) |
| 8.3 | `dragPerturbation({ ballistic, solar })` (+ J₂) | "decades" mode: `orbitLifetime` (averaged a, e) |
| 9.1, 9.2 | `moonPerturbation(EARTH_MOON)` | three-body coast mode (below) |
| 9.3 | `moonPerturbation` + `sunPerturbation(sys, sunPhase)` | three-body coast mode, ~80 days |
| 10.1 | none: Gravis as the central body (μ, R, rotation, air) | as Act I |
| 10.2, 10.3 | n-body mode | n-body mode |

### CR3BP in the sim: three options

1. **The Moon as a third body in the inertial sim** (`moonPerturbation` on a
   circular orbit, Jacobi as a diagnostic via `jacobiFromInertial`). One state,
   one integrator for burns and coasts. It integrates the CR3BP exactly
   (cr3bp.test.ts › the main-sim hook: matches the rotating integration to
   1 km over 8.7 days, Jacobi to 10⁻⁶). Con: RK4 at 0.02 s cannot warp a 15-day
   halo (65 million steps), and there is no closed-form rail.
2. **A separate rotating-frame integration mode** (`cr3bpDerivs`, nondim).
   Natural for halos and ZVCs, well conditioned. Con: a second state and frame
   for burns, attitude, HUD and staging; every interface converts.
3. **Hybrid (recommended).** Keep the inertial SI state as the one truth
   (option 1). During burns: RK4 at 0.02 s with the hooks. Coasting with the
   engines off in a three-body level: a "three-body coast" propagator that
   advances the same equations with `Dopri5` (adaptive; minutes to hours per
   step, a step budget per frame), replacing Kepler rails. The rotating frame
   is display-only (`inertialToRotating` per frame for the trail, ZVCs from
   `zeroVelocityCurves` at the current C). Planners solve in the rotating
   nondimensional frame (`haloOrbit`, `lowEnergyLunarTransfer`) and hand the
   result over with `rotatingToInertial`; because the hook reproduces the model
   exactly, the planned orbit flies unchanged (› the WSB arc in the main sim
   frame flies 78 days to within 20 km of the planned 100 km periapsis).
   Pros: no second physics state, burns stay as they are, the coast mode is
   reusable for n-body. Con: the coast mode is new code (a few dozen lines on
   `Dopri5`).

### n-body

The same pattern: `NBody` holds the massive bodies (stars, planets) and the
craft as a test particle; `advance(dt)` is the per-frame call. For 10.2–10.3
the sim's central-body gravity is switched off and the craft's acceleration
comes from the n-body field (a hook that reads the `NBody` star positions at
t). During burns the craft steps with RK4 at 0.02 s in that field; coasts use
`NBody.advance` with the craft included as a particle. Cost: ~10⁴ steps per
binary period at 10⁻⁹ is far below a frame's budget at any warp the level
needs (the 300-period stability preview takes < 1 s, nbody.test.ts).

### Budgets

- J₂ and drag hooks: a few dozen flops each per RK4 stage.
- `orbitLifetime`: 0.5–40 ms per century (perturbations.test.ts › a century of decay runs in milliseconds, < 200 ms asserted).
- `haloOrbit`: ≈ 80 ms (once, in the planner). `zeroVelocityCurves` 300×300: once per change of C.
- `lowEnergyLunarTransfer`: ≈ 1.2 s for a 288-point θ scan at one Sun phase; the planner should scan in a worker or ship precomputed launch-date tables.

## Milestones

- **M13 (Act VIII):** J₂ hook on Earth's body record; J₂ rails; thermosphere drag above 140 km; decades warp; drag sail part (10 m², 20 kg); levels 8.1–8.3 with headless ★★★ flights.
- **M14 (Act IX):** Moon and Sun hooks; three-body coast mode on Dopri5; rotating-frame view with ZVCs; halo and WSB planners; levels 9.1–9.3.
- **M15 (Act X):** Gravis body; heavy booster part (VehicleConfig change); n-body mode with test-particle craft; binary system data; sandbox editor; levels 10.1–10.3.
- **Each milestone:** tsc, lint, vitest, build; browser pass at 1440 × 900 (60 fps, < 150 draw calls).
