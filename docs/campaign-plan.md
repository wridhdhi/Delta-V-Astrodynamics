# DELTA-V · Campaign plan (all acts)

This plan covers the whole course, from the first hop to other stars. It
keeps the vehicle steady: the Kestrel stack of Acts I–II (boosters, Stage 1,
Stage 2, the Relay-1 payload) stays the base of every act. Each act adds new
hardware on top of it or in place of the payload, only where a topic needs
it. Vehicle choices may change later. The rules from the build spec hold
throughout:

- No faked orbital numbers.
- Every HUD number comes from sim state and carries units.
- Every level has a headless test that flies it to ★★★.

Ten acts, all built (Acts III–X as of 2026-12-25). The mockup's eight acts are kept in
order, with two new ones inserted for landing and parachutes: IV Coming Home
and VII Touchdown.

| Act | Title | Teaches | New hardware |
|---|---|---|---|
| I ✓ | Gravity Well | Δv, the rocket equation, staging, launch sites | Solid boosters, kerolox |
| II ✓ | Shape of Falling | Vis-viva, the six elements, ground track, Kepler's equation | Hydrolox |
| III ✓ | Changing Lanes | Hohmann, bi-elliptic, plane change, phasing | Apogee kick motor (solid), satellite thrusters (monoprop) |
| IV ✓ | Coming Home | Deorbit, the re-entry corridor, heating and g-load, parachutes, booster landing | Capsule with heat shield, retro pack, drogue and main parachutes, S1 legs and grid fins |
| V ✓ | Meeting Up | Rendezvous: phasing, Lambert, navigation, docking | RCS translation quads, docking port |
| VI ✓ | Leaving Home | Patched conics, SOI, porkchop plots, gravity assist, Oberth | Nuclear thermal, ion with xenon tanks |
| VII ✓ | Touchdown | Landing under other gravities and airs: Moon, Mars, Titan | Lander (deep-throttle engine, legs, radar), aeroshell, supersonic parachute |
| VIII ✓ | Real Orbits | Perturbations: J₂, Molniya, drag decay | Drag sail |
| IX ✓ | Three Bodies | CR3BP: Lagrange points, halo orbits, ballistic capture | None (ion and hydrolox) |
| X ✓ | Other Stars | Heavy gravity, n-body, open sandbox | Heavy boosters (6), fusion drive |

## Hardware ladder

The base stack never changes shape. New parts sit in three places:

1. **On top of Stage 2 (upper modules):** kick motor, capsule, lander, departure stage.
2. **On the payload (spacecraft systems):** thrusters, RCS quads, docking port, sensors, drag sail.
3. **On the core (recovery):** S1 landing legs and grid fins, extra boosters.

A level lists the hardware it flies (`hardware: [...]`), so earlier levels
keep their exact vehicle. Every part gets a Design-view row, a Launch-view
model, a mass and a Δv line.

| Part | Act | Numbers | Why it is there |
|---|---|---|---|
| Apogee kick motor | III | Solid, Isp 292 s, 68 kN, 0–2,400 kg propellant (off-loadable), case 150 kg | It burns all its propellant once, so the player sizes the load with the rocket equation |
| Satellite thrusters | III | Hydrazine monoprop, Isp 220 s, 4 × 22 N, 150 kg | Small, slow, precise Δv: phasing and trims; minutes-long burns |
| Capsule | IV | 3,500 kg, 3.9 m blunt body, ablative heat shield, CG offset for L/D ≈ 0.3 | Re-entry heating, g-load and lift steering |
| Retro pack | IV | 3 × 6 kN solids, Isp 230 s, 0–500 kg propellant (off-loadable), 60 kg case; 296 m/s full on the 3.5 t capsule | Deorbit Δv: its load sets the entry angle |
| Drogue and main parachutes | IV, VII | Drogues: 2 × 7 m, Cd 0.55, fill in 2 s, tear above Mach 1.5 or 8 kPa. Mains: 3 × 25 m, Cd 0.8, fill in 5 s, tear above Mach 0.5 or 1.8 kPa. Autopilot opens them at 8 km and 3 km | Terminal velocity v = √(2mg / ρCdA); deploy-limit windows |
| S1 legs and grid fins | IV | 2,000 kg; kerolox restart, 40–100% throttle on 1 engine | Booster landing: boost-back and hoverslam timing |
| RCS translation quads | V | Monoprop, 4 × 4 × 440 N | Relative motion (CW), docking limits |
| Nuclear thermal | VI | Isp 900 s, 110 kN (already in the catalog) | High-Isp departures |
| Ion (Hall) | VI | Isp 1,800 s, 2 N (catalog) plus xenon tanks and solar arrays | Low-thrust spirals: Δv is not Hohmann |
| Lander | VII | Descent stage with hypergolic engine, 10–100% throttle, Isp 311 s, legs, radar altimeter. Ascent stage. | Powered descent; hover throttle follows local g |
| Aeroshell + supersonic parachute | VII | 70° sphere-cone; DGB parachute below Mach 2.2 | Mars EDL: the air is too thin to land on a parachute alone |
| Drag sail | VIII | 10 m², 20 kg | Drag decay that the player controls |
| Heavy boosters | X | 6 boosters, stretched core | Escaping a 2.5 g world |
| Fusion drive | X | Isp 20,000 s (fiction, flagged as such) | Endgame |

## Acts and missions

Numbers are two-body ideals unless stated, μ⊕ = 398,600.4418 km³/s². Each
becomes a test assertion when its level is built.

### III · Changing Lanes (transfers)
Detail in [act3-plan.md](act3-plan.md). Every level starts in a 200 km
parking orbit on the Act II upper stage, with the residual propellant the
ascent left.

- **3.1 Up to GEO.** Hohmann: Δv₁ 2,454.6 m/s from Stage 2, coast 5.26 h, Δv₂ 1,477.3 m/s from the kick motor. The player off-loads the kick motor to about 1,317 kg: e^(Δv/vₑ) sizes it.
- **3.2 The Long Way.** Bi-elliptic to r₂ = 20 r₁. The upper stage holds 4.10 km/s: too little for the Hohmann (4,162 m/s), enough for a bi-elliptic through r_b = 60 r₁ (4,054 m/s).
- **3.3 Tilt at the Node.** From 28.5°: combine the plane change with circularisation at apoapsis. 1,836.5 m/s from the kick motor, against 3,832 m/s for turning the plane in LEO. As built: Stage 2 burns at the descending node (u = 180°); the kick motor steers along the velocity to be gained, its burn centred on the ascending node (u = 0), so the out-of-plane swing during the turn is symmetric (i ends within 0.01°). Above the air the steering loss counts only in-plane misalignment: the out-of-plane thrust is the plane change itself, not a loss.
- **3.4 Slot.** GEO longitude phasing with the satellite alone (Stage 2 and the kick motor long gone), on its hydrazine thrusters: 4 × 22 N, Isp 220 s, 150 kg, 172.7 m/s. Moving 15° east costs 2 × 44.6 m/s in one day, 2 × 21.8 in two, 2 × 8.6 in five (vis-viva; T₁ = T₀(1 − Δλ/360N)). The player picks 1–5 days in the Design view's phasing planner; the goal allows 6 days, ±0.1° and drift ≤ 0.05°/day. Fuel trades against time.

### IV · Coming Home (re-entry, parachutes, booster landing)
- **4.1 Deorbit.** The retro burn sets the entry flight-path angle γ at 120 km. There is a corridor: too shallow skips out, too steep exceeds the g and heat limits. The HUD shows γ, g-load, heat flux (Sutton–Graves q̇ = k√(ρ/rₙ)v³) and total heat load against the shield budget.
- **4.2 Under Canopy.** Drogue then mains, each inside its Mach and q window. Wrong timing tears the canopy or lands hard. Splashdown under 9 m/s.
- **4.3 Pinpoint.** Land in a 20 km circle. Downrange is set by deorbit timing; crossrange by bank angle, rolling the capsule's lift vector.
- **As built (M9a–c, 2026-12-16).** Speed of sound from the US-76 temperature profile; density stays exponential. Capsule "Wren": 3,500 kg, 3.9 m, nose radius 4.7 m, Cd(Mach) table, L/D up to 0.3 hypersonic (0 subsonic), trim α 20°, bank rate 15°/s, lost above 25 m/s at contact. The entry is predicted on the flight's own force model (`sim/entry.ts`): the Design view's Entry planner flies the retro burn (finite, centred on its time) and the entry to the water in a few ms, and matches the flight to 0.01 g and 0.1 MJ/m². 4.1 from 300 km: half a pack (153 m/s, γ −2.15° at 120 km) gives 2.78 g and 72 MJ/m²; a full pack 4.7 g (over the 4 g limit); a fifth 122 MJ/m² (burns through). 4.2 fixes the load at half; the player opens the canopies with Space (jolt 4.0 g on the plan, splash 6.9 m/s). 4.3: a numeric predictor-corrector (`sim/entryGuidance.ts`) solves the lift share cos φ every 4 s and reverses the bank on a shrinking crossrange deadband; the player picks the burn time (T+20:00–30:00). At T+25:00 it splashes 0.2 km from the ship; every second earlier or later moves the splash ≈ 7.1 km.
- **4.4 Booster Back.** S1 returns after staging: flip, boost-back, entry burn, then a hoverslam onto the pad. The engine throttles only to 40%, so a full-thrust stop costs Δv = √(2·h·(a − g)) and has to start at the right height.
- **As built (M9d, 2026-12-16).** The flight begins at staging, flown from the pad on the standard stack (lofted, turn ending at 120 km) until Stage 1 is down to a 31 t reserve: T+158 s, 73 km, 1.90 km/s, 80 km downrange, γ 26°. Stage 1 carries legs and grid fins (+2 t dry). Simplifications: on its own the booster's attitude is held by its flight computer (the axis turns at 10°/s, no rotational dynamics); drag acts along the air-relative velocity (C_d 1.0 on the core section) and the grid fins give lift up to 0.15 of the drag across it; no q·α breakup. Burns: boostback on 9 engines (throttled to ≤ 5 g, 2,299 m/s, 23.4 t), entry burn on 3 below 55 km down to 0.9 km/s (620 m/s, 4.0 t), landing burn on 3 with a 40% floor (1.48× the weight at the floor: it cannot hover). The boostback steers on a point-mass impact predictor (sim/booster.ts, RK4 at 0.5 s, entry burn included) that matches the sim's own fall to within 1 km. The landing burn throttles on a constant-deceleration profile and diverts with ZEM/ZEV, tilting at most 15° (3° in the last 200 m). Touchdown limits 6 m/s down, 2 m/s sideways, 10°; pad radius 25 m. The player picks the ignition height in the Design view's Landing planner: it lands lit between 1.44 and 3.75 km; at 2 km it touches down at 1.4 m/s, 6.2 m from the centre, on 1,933 kg (★★ ≤ 10 m, ★★★ < 2,000 kg); the default 4 km stops 76 m up and falls, 1 km hits at 13 m/s.

### V · Meeting Up (rendezvous)
- **5.1 Catch-up.** Phasing orbit to a target 30° ahead: the 2.3 idea again, now between two craft.
- **5.2 Lambert.** Intercept in a fixed time: the two-point boundary problem. The game solves it and shows the solution's Δv.
- **5.3 Noisy Eyes.** Navigate on noisy range and angle measurements. A Kalman filter's covariance ellipse shrinks as data comes in.
- **5.4 Soft Dock.** The last 200 m in the target's LVLH frame with the Clohessy–Wiltshire equations. Contact limits: closing 0.03–0.15 m/s, lateral < 0.1 m, angle < 2°.
- **As built (M10a–d, 2026-12-24).** The chaser is Relay-1 alone in orbit (i 51.6°), with four RCS quads (16 × 440 N, Isp 220 s, 60 kg) fed from its 150 kg hydrazine tank; 5.4 adds a 40 kg docking port. The target "Outpost" flies two-body beside the sim (`SimState.target`). Translation is a continuous duty command (pulse-width averaged); propellant flow is Σ|F|/(Isp·g₀), so the guidance turns the axis onto the burn when more than 0.5 m/s is left. New pure modules: `sim/lambert.ts` (universal variables, bisection on ψ), `sim/cw.ts` (Hill frame, CW propagation and two-impulse targeting), `sim/kalman.ts` (EKF on the target's inertial state, two-body STM, Joseph update, seeded mulberry32 noise), `sim/rcs.ts`; guidance and cards in `game/rendezvous.ts` and `game/rendezvousCards.ts`. Keys: Y/N fore/aft, U/M up/down, O/L left/right (held; duty = throttle, set to 25% at start).
  - 5.1: target 30° ahead on the same 400 km circle; hold 2 km behind. N revolutions (3–8) on a lower phasing orbit; for N = 4 Need is 108.71 m/s, the flight spends 108.73 m/s and stops 102 m from the hold point on 99 kg (★★ < 300 m, ★★★ within 3% of Need).
  - 5.2: from 300 km to a target at 420 km, 6° ahead; hold 500 m behind. The porkchop (depart 300–5,400 s × flight 1,200–4,200 s, 46 × 30 cells, refined) has its minimum at 68.49 m/s (depart 2,071 s, 2,751 s in flight); flown there it spends 68.50 m/s and ends 2.7 m off. The default (600 s, 2,400 s) needs 252 m/s and runs the tank dry. Cells within 1e-3 of sin Δν = 0 or with perigee under 150 km are left out.
  - 5.3: chaser 5 km behind and 600 m below; range σ 2 m + 0.2%, angles σ 2 mrad, a fix every 10 s inside 10 km (seed 5301). The burn aims at the estimate; arrival at T+70:00 is judged on the truth. Burn at T+1:00: 4.7 km miss (rv-miss); at T+25:00: 8.9 m on 1.22 m/s (+39% over the cheapest transfer, 0.87 m/s at T+6:40), ★★★; at T+40:00: 1.78 m/s, ★★ only.
  - 5.4: ports 200 m apart on V-bar. A PD law on the port's offset (velocity includes ω × arm: the body pitches at the orbit rate) cancels the CW push 2nẏ all the way in and slows to 0.07 m/s for the last 6 m. At 0.2 m/s: contact 0.070 m/s, 1.2 cm, 0.11°, 0.75 kg, 18 min (★★ < 5 cm, ★★★ < 0.8 kg); 0.05 m/s runs out of the hour; 0.5 m/s docks on 1.31 kg. By hand the pilot can latch; ramming at 0.4 m/s is a hard dock.
  - Simplifications: the filter knows the chaser's own state exactly; no plume impingement, no attitude dynamics for the target (it holds LVLH), contact is a latch test (no contact dynamics). Rails coast only when nothing is thrusting and the craft are more than 20 km apart; close in and on 5.3–5.4 warp stops at 100×. In the scene both craft are drawn at the chaser's magnification, each scaled about its docking port so the ports meet where they truly do.

### VI · Leaving Home (patched conics)
- **6.1 Moonshot.** TLI from LEO (≈ 3.13 km/s), SOI switch at 66,100 km, lunar orbit insertion (≈ 0.8 km/s for 100 km).
- **6.2 Red Window.** Earth to Mars from a porkchop plot (C3 ≈ 8.7 km²/s² at the 2033 window). The ion stage shows why low thrust is not Hohmann.
- **6.3 Slingshot.** Venus or Earth gravity assist. The B-plane aim sets the turn angle δ = 2 asin(1 / (1 + rₚv∞²/μ)).
- **6.4 Europa Capture.** Oberth: capture burns deep in Jupiter's well, about 0.9 km/s at 5 R_J against several km/s far out.
- **As built (M11a–d, 2026-12-24).** Bodies, ephemerides (mean J2000 elements, ecliptic → Earth-equatorial game frame), patched conics and Lambert are in `src/sim` (see docs/bodies.md); the levels' planners, goal checks and the probe's build are in `src/game/voyage.ts`. Every planner aims on the flight's own patched-conic model; the burns are flown finite and closed-loop, so what they miss shows up as a measured correction. The Pathfinder probe (1.5 t) rides a departure stage (liquid engine in the kick slot, relights, J drops it) and/or carries a 2 N Hall thruster (Isp 1,800 s, 300 kg xenon). The voyage Launch view (`scene/launch/VoyageScene.tsx`) is drawn about whichever body holds the flight, at true scale, with the voyage's bodies, SOI circles, the current conic and the flown path (3–8 draw calls, 60 fps); warp goes to 1,000,000× on rails, 10,000× while the ion engine burns (RK4 sized to the orbit).
  - 6.1: starts in a 200 km parking orbit in the Moon's plane (epoch 2030-07-01). The planner times TLI so the hyperbola meets the 66,100 km sphere with the impact parameter for a 100 km perilune; a correction at the SOI fixes what the finite burn missed; LOI at perilune brakes to circular. At 3,130 m/s: correction 0.3 m/s, LOI 794 m/s, 3.93 km/s in all, 100 km circular, ★★★. The default 3,200 m/s arrives at v∞ 1.48 km/s: LOI 1.11 km/s, 4.33 km/s, ★. 3,110 m/s never reaches the Moon; without the correction LOI rounds off at 28 km (wrong orbit).
  - 6.2: porkchop of 51 × 41 Lambert arcs (Earth → Mars, 2033 window): least C3 7.80 km²/s², leaving 2033-04-29 for 275 days. The nuclear stage burns at T+30 min from a parking orbit whose plane holds the departure asymptote, cut on C3 (within 0.002%). Out of Earth's SOI the ion engine re-aims on a fresh Lambert arc (≈ 173 m/s over ≈ 1.9 days) and trims the periapsis at Mars's SOI (≈ 10 m/s): 600 km pass, ★★★. The default cell (day 30, 250 days) needs C3 16.0 (105% over the least): ★★. Without the re-aim the probe misses Mars's SOI.
  - 6.3: starts 20 days out on an Earth → Venus arc aimed at the centre (v∞ 3.56 km/s). The ion engine aims the B-plane (11 m/s for a 400 km pass, trim 4 m/s at the SOI): δ turns v∞ and the perihelion drops from 0.722 to 0.532 AU, ★★★. Planned perihelion 0.538 AU at 250 km, 0.592 at 8,000 km, 0.646 at the default 20,000 km (weak flyby). With no aim the probe hits Venus.
  - 6.4: starts 25 Gm out on Jupiter's SOI hyperbola at the Hohmann v∞ 5.64 km/s, aimed at the periapsis picked; one burn there captures into a 200 R_J apoapsis orbit. Capture Δv 0.82 km/s at 4 R_J, 0.92 at 5, 1.28 at 10, 1.77 at 20, 2.38 at 40; the stage holds 1.21 km/s. At 5 R_J: 917 m/s, apoapsis 199 R_J, ★★★. The default 20 R_J runs out of propellant and is not captured.
  - Simplifications: two-body motion inside each sphere of influence, frames switched at the SOI edge (found to 0.5 s); planets on mean Keplerian elements; the Sun's and the planets' radii are the only collision surfaces off Earth; the Design view draws the probe without its departure stage; Europa is not a separate SOI in 6.4.

### VII · Touchdown (other gravities and airs)
- **7.1 Moon: Powered Descent.** Descent from 15 km periapsis. g = 1.62 m/s², so the hover throttle is m·g/T. Touchdown under 2 m/s vertical, 1 m/s lateral, < 8° tilt.
- **7.2 Mars: Seven Minutes.** Aeroshell entry, supersonic parachute below Mach 2.2, heat shield jettison, then powered landing. ρ₀ = 0.020 kg/m³ and H = 11.1 km, so the parachute alone still hits at about 60 m/s. The player must find this, not be told.
- **7.3 Titan: Long Float.** g = 1.35 m/s² and ρ₀ = 5.4 kg/m³: a parachute alone lands at about 5 m/s. Thick air with low gravity is the reverse of Mars.
- **7.4 Ride Home.** Lunar ascent stage to rendezvous with an orbiter (Act V skills, 1.62 m/s² gravity).
- **As built (M12a–d, 2026-12-25).** The lander model is in `src/sim/lander.ts` (pure, RK4 at dt 0.02 s); levels, the flight computer and the goal checks are in `src/game/lander.ts` and `landerGuidance.ts`. Three craft: **Heron** (Moon; descent stage in the kick slot, 45 kN, 10–100% throttle, Isp 311 s, legs, radar altimeter, 8.2 t tanks; 16 kN ascent stage on the satellite slot, 2.35 t), **Kite** (Mars; 3.0 m 70° sphere-cone aeroshell, 13 m DGB parachute that opens only under Mach 2.2 and 900 Pa, shield and backshell jettison, 6.8 kN throttled lander) and **Lantern** (Titan probe; 8.3 m main canopy, a descent canopy of the player's size, 180-minute battery, no engine). Each level leaves the player one choice (PDI range, backshell-separation height, descent-canopy diameter, liftoff time); the computer flies it and the planner shows the physics of that choice, not its outcome. A canopy opened outside its Mach or q window tears. Touchdown is judged on vertical speed, lateral speed and tilt. Under a full canopy the craft floats on coarse steps (1,000×, down to 300 m). Launch view: `scene/launch/LanderScene.tsx`, orthographic about the craft, local vertical up, the ground arc, the trail and the coast conic (3–10 draw calls, 59–60 fps at 1440×900 on every level). Design view: Stack rows with mass and Δv per stage, the Δv budget, the planner and a turntable model (12–14 draw calls).
  - 7.1: 15 × 100 km orbit, 6,642 kg of descent propellant. E-guidance brakes to a low gate 120 m over the site; then the rate of descent follows the radar altitude (h/30, 0.8–4 m/s). Perilune speed 1,692 m/s. PDI at 450 km: 6,239 kg, 1,937 m/s, touchdown 0.80 m/s down, 0.00 m/s sideways, 0° tilt, on the site, ★★★. The default 600 km: 6,405 kg, 2,009 m/s, ★★. 300 km: full thrust cannot stop it in time (late-pdi). 800 km: the tanks run dry (fuel). Hover throttle 48% at PDI mass, about 25% at touchdown.
  - 7.2: entry at 125 km, 5.8 km/s, −12°. The DGB opens at Mach 2.0, about 12 km (q ≈ 670 Pa); peak 7.0 g and 411 kW/m². **On the parachute alone Kite hits at 55.0 m/s** (the default plan; fail "parachute-only"). Backshell separation at 300 m (falling 56 m/s): 29 kg of propellant, 109 m/s, touchdown 0.8 m/s, ★★★; 250 m lands on 28 kg; 150–200 m is too late (late-burn); above about 1.7 km the 60 kg runs out. About 400 s from the entry interface to the ground.
  - 7.3: entry at 600 km, 6 km/s, −40°: peak 17.2 g, 352 kW/m²; main canopy at Mach 1.5 (≈ 138 km), the descent canopy 15 minutes later. Touchdown speed and battery by descent-canopy diameter: 1.5 m → 6.96 m/s (hard touchdown); 2.0 m → 5.96 m/s, 69%; 2.5 m → 5.14 m/s, 78%; 2.8 m → 4.73 m/s, 84%, ★★★; 3.0 m → 4.49 m/s, 88%; 3.5 m → 3.96 m/s, 98%; 4 m and up (the default 8.3 m) → the battery runs out before touchdown. The default 8.3 m would land at about 1.8 m/s by v = √(2mg/ρ₀C_dA), but too slowly for the battery: the player has to trade softness for time.
  - 7.4: Heron's ascent stage from the site (2,350 kg, 2,181 m/s) to the orbiter Albatross at 100 km. The ascent cuts off on apolune: insertion 15.0 × 100.3 km. Then a Lambert transfer (TPI) at insertion + 600 s, a correction 900 s before arrival, braking and an approach to 120 m. The orbiter is overhead every 118 minutes (n − ω = 3.05°/min). Liftoff at T+18:00: 2,120 kg, 1,885 m/s, holding 120 m off at 0.06 m/s, ★★★; 15:00 and 20:00 succeed with less margin; the default T+0 reaches the 15 × 100 km orbit but runs dry on the catch-up (fuel); 22:00 and later also fail.
  - Simplifications: a smooth spherical surface (no terrain, craters or slopes); the Moon has no mascons; canopies inflate on a fixed time and swing is not modelled; the Mars lander drops straight out of the backshell (no avoidance divert); the flight computer, not the player, steers each descent and ascent.

### VIII · Real Orbits (perturbations)
- **8.1 Sun-Sync.** J₂ node drift: choose i so that Ω̇ = 0.9856°/day (97.79° at 600 km).
- **8.2 Molniya.** 63.4° freezes ω. Any other inclination lets apogee drift off the target hemisphere.
- **8.3 Decay.** Drag lifetime and the solar-activity spread. Deploy the drag sail to reenter within 25 years.
- **As built (M13, 2026-12-25).** Goals are judged on mean elements: `src/sim/meanElements.ts` averages the osculating state over one revolution (numerically, under J₂) and maps mean to osculating for the start states. J₂ rails (`J2Rails`, secular Ω̇, ω̇, Ṁ on the mean orbit) carry warp to 10,000,000×; `src/sim/decayRails.ts` integrates the mean a and e under J₂ plus the thermosphere and the solar cycle (Heun) at 315,576,000× (10 years a second). The levels' planners, burns, watches and verdicts are in `src/game/realOrbits.ts` (hooked into the session as the rendezvous flight is), the HUD and Debrief rows in `src/game/realHud.ts`. The orbit view draws, from the mean orbit, the ascending node and the Sun's right ascension (8.1) or the line through the mean perigee (8.2), so the drift shows at warp (`scene/launch/RealOrbitCues.tsx`, 2 draw calls); above one revolution per ~6 frames the flown path gives way to the current orbit. 60 fps, 11–30 draw calls.
  - 8.1: starts at 600 km, i 97.0°, LTAN 10:30. One plane change at the node (finite, closed loop, cut on velocity-to-gain), then a 365-day watch of the node rate. At 97.79°: mean i 97.790°, mean altitude 599.7 km, node 0.9861°/day, LTAN 10:30 → 10:31, Δv 104.5 m/s (ideal 104.1), ★★★. The default 97.0° fails: node-drift (0.886°/day, −145 min/yr).
  - 8.2: starts at 600 km, i 62.0°. Two burns: plane change at the node, then the apogee raise at u = 270° (the planner aims the osculating apogee so the mean a lands on 26,562 km: osculating − mean a ≈ −126 km). At 63.435°: mean a 26,561.8 km, perigee 602 km, ω 270.78°, drift 0.148°/yr over 5 years, Δv 2,590 m/s (ideal 2,583), ★★★ (< 0.2°/yr). The default 62.0° fails: perigee-drift (≈ 6.2°/yr).
  - 8.3: Kite-7 (150 kg, 1 m²) at 750 km, 98.39°, from the solar minimum. Bare: 111 years (110.5 from the maximum), the 25-year ceiling 633 km. With the drag sail (10 m², 20 kg, B = 0.142 m²/kg): 11.3 years (11.3 from the maximum), ceiling 812 km. The player answers the ceiling with the sail (★★★ within 25 km). Flown with the sail: re-entry after 11.3 years, ★★★; bare: lifetime fail at 25 years.
  - Simplifications: J₂ only (no J₃, no lunisolar terms, which in reality also move a Molniya's ω); one-revolution numeric averaging, not Brouwer theory; the Sun's right ascension moves at the mean rate (no equation of time); drag acts on the mean a and e only (no along-track phase); the solar cycle is a fixed 11-year sine in F10.7 and Ap; 8.2 is two burns, not a launch; Kite-7's sail is drawn smaller than to scale.

### IX · Three Bodies (CR3BP)
- **9.1 L1.** Jacobi constant and zero-velocity curves: the energy needed to reach L1.
- **9.2 Halo L2.** Station-keeping on an unstable halo orbit (tiny trims, as with real L2 missions).
- **9.3 Ballistic Capture.** Low-energy lunar transfer: cheaper than Hohmann and slower.
- **As built (M14, 2026-12-25).** The inertial Earth-centred SI state stays the one truth: the Moon (and for 9.3 the Sun, bicircular) act through the sim's perturbation hooks, and with the engines off the sim coasts on an adaptive Dopri5 integrator (`sim/threeBodyCoast.ts`, `Simulation.coaster`) in place of the Kepler rails, up to 1,000,000×. The rotating frame is display only: the Launch view (`scene/launch/FieldScene.tsx`, 3–11 draw calls, 60 fps) draws the Earth, the Moon, L1–L5, the zero-velocity curves at the craft's current C, the reference halo, the flown path (sampled at the integrator's own steps) and the Sun's direction. Planners solve in the rotating nondimensional frame and hand over through `rotatingToInertial` (`game/threeBody.ts`); the session talks to the level logic through `FieldFlight` (`game/fieldFlight.ts`). Burns are flown finite, closed-loop (TLI cut on two-body energy, arrival and LOI on velocity to be gained); corrections are shots on the full model, solved one propagation per frame (warp held at 1× meanwhile) so no frame waits for them.
  - 9.1: TLI from a 200 km parking orbit, the probe on a hydrolox departure stage (85% load). C(L1) 3.1883, C(L2) 3.1722; L1 at 0.836915. The gate opens at 3,090 m/s but a tangential TLI keeps its angular momentum: the arc passes L1 only from 3,112 m/s (planner's best 3,112 + 698 = 3,810 m/s, stored in act9.json and checked by the search in act9.test). At 3,115 m/s: corrections 2.45 and 1.09 m/s, arrival burn 738 m/s, stopped 17 km from L1 on day 12.5, 3,857 m/s in all (1.2% over best), ★★★. The default 3,090 m/s fails "gate-shut"; 3,100 m/s fails "short-of-l1".
  - 9.2: the 9,000 km L2 halo (period 14.81 d, λ = 1,163, e-folding 2.10 d), started with a 10 cm/s insertion error; trims are minimum-norm Δv that kill the unstable mode (left eigenvector of the monodromy, carried by the STM), aimed on a velocity estimate with 1 cm/s seeded noise, flown on the RCS. 60 days: every 1 d 53 trims 0.94 m/s; 2 d 26 trims 0.72 m/s, largest deviation 35 km, ★★★; the default 7 d 8 trims 3.78 m/s (249 km), ★★. No trims leaves the halo (1,000 km) on day 10; trims that kill the stable mode instead also leave.
  - 9.3: 35 launch days (the Sun 98°–314° from the Earth–Moon line at arrival), each a low-energy arc precomputed with `lowEnergyLunarTransfer` (`levels/wsbArcs.json`, 3.856–3.863 km/s, 77–99 days, out to 1.36–1.40 million km) and reflown by a backward shot from the lunar periapsis at 0.995 of escape speed. Corrections aim the signed lunar periapsis distance (free arrival time; minimum-norm Newton), the LOI time is re-predicted two hours out. Every one of the 35 arcs flies to 100 ± 10 km circular, ★★★ (launch day 18.6: corrections 0.11, 0.17, 0.20 m/s, LOI 666 m/s, 3,858 m/s, 86.4 days). The Hohmann route on the same model costs 3,954 m/s in 5.7 days; the stage (56.5% load, 3.92 km/s) runs dry in its LOI (default, fails "fuel").
  - Simplifications: circular coplanar Moon (CR3BP) and a circular Sun (bicircular model) as perturbation hooks; navigation noise only in 9.2; the planners' best values are stored with the levels (no frame waits ~1 s for the search). Corrections may still cost one frame of ~50 ms (the first propagation of a shot); the Debrief's end-of-flight frame likewise.

### X · Other Stars
- **10.1 Heavy World.** 2.5 g surface: the base stack cannot lift off. Six heavy boosters and the rocket equation's tyranny.
  - **As built (M15 part, 2026-12-25).** Flown at Gravis, a 1.4 g world (2.10 M⊕, 1.224 R⊕, 24 h day, Earth's air with its scale height shrunk to 5.14 km): body `gravis` in `src/sim/bodies.ts`, level data in `src/game/levels/act10.json` (act X), flight and guidance in `src/game/heavy.ts`. The 2.5 g world stays the cautionary case in the planner: the same six-booster stack reaches 13% of orbital speed there. `VehicleConfig.heavyBoosters` (0, 2, 4 or 6; 54.4 t each, 2.59 MN) flies in place of the standard boosters (`boosterCount` keeps its meaning). The planner shows TWR at 1.4 g, the stack's vacuum Δv, the circular speed, and a planar point-mass model (kick angle and losses). The Launch view is drawn about Gravis at true scale (Act VI layers), the stack in an inset tilted against the local vertical.
  - Measured: base stack TWR 0.99 at 1.4 g; with six heavies 2.33. Six heavies and a hydrolox Stage 2: periapsis 121 km, apoapsis 552 km, 1,996 kg of Stage 2 propellant left (the model says 2,254 kg), losses 2.57 / 0.10 / 0.15 km/s, ★★★ (≥ 1.5 t). Four heavies: 826 kg left, ★★. Six heavies with the kerolox Stage 2: falls back (periapsis −524 km). The base stack, or four standard boosters: breaks up below 66 km.
  - Deviations: the base stack, at TWR 0.99, does lift off once it has burned some propellant, then breaks up (the plan said "cannot lift off"; the test accepts any failure below 100 km); ★★★ is 1.5 t, not 2 t, as flown; a hydrolox Stage 2 is needed (kerolox loses the model's 106 kg margin to steering); the guidance keeps Stage 2's pitch at or above the horizon, caps the kick at 19° (21° and up breaks the stack up at max q) and holds the air-relative velocity while q > 2 kPa.
- **10.2 Two Suns.** Circumbinary orbit under full n-body gravity. Which orbits stay stable?
- **10.3 Open Galaxy.** Sandbox with the fusion drive.
- **As built, 10.2–10.3 (M15 partial, 2026-12-25).** Kepler-16 (0.6897 + 0.20255 M☉, a_b = 0.22431 AU, e = 0.1594, period 41.08 d; 10.3 adds Kepler-16b, 0.333 M_J at 0.7048 AU). The stars (and the planet) fly an `NBody` integration about their barycentre (`NBodyField` in `sim/threeBodyCoast.ts`); coasts carry the craft as a test particle of the same system (Dopri5, up to 1,000,000×). The sim keeps the monopole μ_total/r² as its central term and the hook adds the field minus the monopole, so the acceleration it integrates is exactly the n-body field (act10nbody.test checks it to 1e-12); keeping μ_total lets the osculating barycentric elements in the HUD stay meaningful. Plans are conics on the monopole (the arrival hyperbola, Lambert with the cheapest transfer angle); corrections shoot the full field one propagation per frame; capture and arrival burns aim for the circular speed with the binary's averaged quadrupole, v² = μ/r·[1 + ¾q(1−q)(1 + 3e²/2)(a_b/r)²]. The fusion drive (Isp 20,000 s, 500 kN, 8 t) is flagged as fiction in the Parts list, the stack, the planner, the Mission card and the cards. Launch view: the inertial barycentric frame in units of a_b, the stars, the planet, the chosen orbit, the critical ring, the planned arc and the path (6–9 draw calls, 60 fps); telemetry shows radii from the barycentre.
  - Critical radius: `circumbinaryStability` (Holman & Wiegert's experiment, 8 phases, 300 binary periods) on this binary keeps every phase from 2.66 a_b out (2.64: 7 of 8, 2.60: 5 of 8, 2.50: 2 of 8, 2.0: none); the Holman–Wiegert fit gives 2.88. The scan (≈ 8 s) is stored with the levels and act10nbody.test reproduces the rows at the edge.
  - 10.2: Pathfinder starts 40 days out (4.57 a_b) on a hyperbola, v∞ 10 km/s, periapsis at the capture radius picked (2.0–4.0 a_b); the fusion stage at 15% holds 22.9 km/s. At 2.8 a_b: corrections 181 and 0.47 m/s, capture 15.61 km/s (planned 15.38), 2.800 a_b, e 0.017, largest e 0.053 over 15 binary periods (616 d), star energy drift 3.4e-10, ★★★ (5.3% outside the critical radius). 2.7 a_b ★★★ (largest e 0.074); 4.0 a_b ★★. The default 2.0 a_b passes e 0.12 within half a binary period and fails "unstable"; 2.6 a_b after 8.3 periods.
  - 10.3: from a circular orbit at 4.0 a_b, any radius 2.0–7.0 a_b in 15–200 days; the stage at 20% holds 30.0 km/s. 3.0 a_b in 30 days: Lambert 13.11 + 12.01 km/s at 42°; flown departure 13.11 km/s, corrections 96 and 0.39 m/s, arrival 12.41 km/s, 3.000 a_b, e 0.015, largest e 0.039 over 5 periods, 25.62 km/s, transfer 30.0 d, ★★★. The default (2.2 a_b in 120 days, 4.93 + 4.92 km/s) arrives and fails "unstable" after 1.8 periods; 3.0 a_b in 20 days needs 38.3 km/s and fails "fuel"; 5.0 a_b in 60 days is ★★.
  - Simplifications: coplanar bodies; the planet starts on a circular orbit; the critical radius is the binary's alone (the planet is left out of the scan); the Telemetry card hides its steering-loss bars on these levels (thrust off the velocity is the plan in a Lambert departure). 10.1 is built separately.

## Model changes, in the order they are needed

Each change is additive. Earth defaults leave every earlier level and test
unchanged. The Act I–II level tests are the regression gate for every
milestone.

| Act | Sim change |
|---|---|
| III | Kick stage (a fourth stage id). In-orbit separations: debris on orbits clear of the air coast on rails with the vehicle. Planned burns on a solid: lit half a burn before the point, cannot be cut. 10,000× rails warp. Deep zoom. Velocity-to-be-gained steering. Slot goal. Monoprop thrusters with long low-thrust burns. |
| IV ✓ | US-76 temperature, so speed of sound and Mach. Mach-dependent Cd of blunt bodies. Capsule lift from CG offset, with bank angle. Sutton–Graves heating, heat load and ablator budget. g-load limit. Parachute model: deploy windows, inflation, Cd·A, tearing. Surface contact: splashdown and landing-leg limits. In-air restart and minimum throttle. Grid-fin aero control. |
| V ✓ | A second propagated vehicle (target), the LVLH frame, translation RCS (6-DOF keys), contact limits, a Lambert solver, a measurement model and a Kalman filter. |
| VI ✓ | **Body abstraction:** μ, radius, rotation, atmosphere model, J₂, SOI radius and Kepler ephemeris per body, replacing the Earth constants one call site at a time. Then patched conics with SOI frame switching (on rails too), heliocentric view and zoom, porkchop grid. Low-thrust burns under warp (step size adapted to thrust). |
| VII ✓ | Surface gravity and air per body (Mars, Titan); the lander's 10–100% throttle; radar altitude over the surface; landing-contact limits; aeroshell and supersonic parachute; powered-descent guidance for the autopilot. |
| VIII ✓ | J₂ in the integrator and its secular rates on rails; drag with solar activity; a long-duration decay run with averaged elements. |
| IX ✓ | CR3BP integrator in the rotating frame, Jacobi constant, Lagrange points, differential correction for halos, zero-velocity-curve view. |
| X ✓ | n-body integrator (adaptive step); custom bodies (2.5 g world, binary star). |

## Milestones

One milestone per hand-off. Each must pass tsc, lint, vitest and build, plus
a browser pass at 1440 × 900 (60 fps, < 150 draw calls).

| Milestone | Scope |
|---|---|
| M8a ✓ | Kick motor stage. In-orbit separation on rails. Solid planned burns. Level-defined hardware and residual Stage 2 propellant. Level **3.1 Up to GEO**. |
| M8b ✓ | 10,000× warp, deep zoom. Level 3.2 bi-elliptic (transfer planner, r_b 20–58 r₁). |
| M8c ✓ | Velocity-to-be-gained burns, node burn points, line of nodes in the scene. Level 3.3 plane change. |
| M8d ✓ | Satellite stage `sat` (hydrazine thrusters), slot goal, phasing planner. Level 3.4 phasing. |
| M9a–c ✓ | Act IV: Mach, heating, capsule, retro pack, parachutes, splashdown, entry planner, lift guidance. Levels 4.1–4.3. |
| M9d ✓ | Booster landing: legs, grid fins, 3-of-9 engine relights, 40% throttle floor, impact predictor, landing planner. Level 4.4. |
| M10a–d ✓ | Act V: second vehicle, LVLH, RCS translation, Lambert, Kalman, docking. |
| M11a–d ✓ | Act VI: body abstraction, patched conics, heliocentric view, ion spirals. Levels 6.1–6.4. |
| M12a–d ✓ | Act VII: Moon, Mars, Titan descent; lunar ascent. Levels 7.1–7.4. |
| M13 ✓ | Act VIII perturbations: mean elements, J₂ rails to 10,000,000×, decay rails at 10 years a second, the drag sail. Levels 8.1–8.3. |
| M14 ✓ | Act IX CR3BP: perturbation-hook coast on Dopri5, rotating-frame view with zero-velocity curves, halo station keeping, low-energy transfers. Levels 9.1–9.3. |
| M15 ✓ | Act X: 10.1 Heavy World (Gravis, heavy boosters); n-body and the sandbox: Kepler-16 under full n-body gravity, the circumbinary stability scan, the fusion drive (fiction). Levels 10.1–10.3. |
