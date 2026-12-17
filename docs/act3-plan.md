# Act III · Transfers — plan

Act II taught one orbit at a time (vis-viva, the six elements, the ground track, Kepler's equation).
Act III moves between orbits: Hohmann, bi-elliptic, plane change, phasing. Every level starts in a
200 km parking orbit (like Act II), so each flight is about one idea and takes minutes, not an ascent
plus hours of coasting.

All numbers below are two-body, μ = 398,600.4418 km³/s², R⊕ = 6,378.137 km, computed by
script (they become level-test assertions, as in Act II).

## Levels

### 3.1 Up to GEO — Hohmann
- **Teaches:** the two-burn transfer between circular orbits. Δv₁ at periapsis, coast half an ellipse, Δv₂ at apoapsis.
- **Start:** 200 km circular, i = 0 (an equatorial parking orbit keeps the plane out of it; 3.3 adds the plane).
- **Goal:** circular 35,786 ± 100 km, e < 0.001, at most 2 burns.
- **Numbers:** Δv₁ = 2,454.6 m/s, Δv₂ = 1,477.3 m/s, total 3,931.9 m/s. Transfer time π√(a³/μ) = 5.26 h.
- **KEPLER cards:** ignition (vis-viva for Δv₁), SECO (the transfer ellipse and its half period), second ignition (vis-viva at Ap for Δv₂).
- **★★★:** e < 0.0005 at the end.
- **Vehicle:** the hydrolox upper stage from Act II. Δv₁ is a minutes-long burn, so Need carries a finite-burn allowance as 2.1 does.

### 3.2 The Long Way — bi-elliptic
- **Teaches:** three burns can beat two. A bi-elliptic transfer always wins once r₂/r₁ > 15.58. Between 11.94 and 15.58 it wins only if the turn-around radius r_b is large enough.
- **Start:** 200 km circular, i = 0.
- **Goal:** circular at r₂ = 20 r₁ (alt 125,185 km) ± 500 km. Total Δv spent must be below the Hohmann figure: a new goal field, `dvSpentMaxKmS`.
- **Numbers:**
  - Hohmann: 4,162.5 m/s.
  - Bi-elliptic via r_b = 60 r₁: 4,053.6 m/s, saving 109 m/s.
  - The r_b → ∞ limit is 3,945.3 m/s.
  - The price is time: days instead of 17.6 h.
- **Design view:** a small transfer planner with an r_b slider showing Δv and time of flight for both transfers. This is where the 11.94 / 15.58 thresholds become visible.
- **★★★:** total Δv within 1% of the ideal bi-elliptic for the r_b the player flew.

### 3.3 Tilt at the Node — plane change
- **Teaches:** turning the velocity costs 2v·sin(Δi/2), so do it where v is small (apoapsis), and combine it with a burn you make anyway.
- **Start:** 200 km circular at 28.5° (the inclination a Kestrel Point launch gives).
- **Goal:** GEO, e < 0.001, i < 0.1°, at most 2 burns.
- **Numbers:**
  - Turning the 28.5° in LEO: 3,832 m/s, more than the whole transfer.
  - Turning it at GEO apoapsis together with circularisation: 1,836.5 m/s, against 1,477.3 m/s for circularising alone. The plane change costs only 359 m/s there.
  - Mission total: 2,454.6 + 1,836.5 = 4,291 m/s.
- **Constraint:** the GTO apoapsis must sit on the line of nodes, so burn 1 goes at a node (u = 0 or 180°).
- **★★★:** i < 0.02°.

### 3.4 Slot — GEO phasing
- **Teaches:** to move along an orbit, change the period. Drift rate = 360° · ΔT / T per revolution. It is the same idea as 2.3 (period → where you are), now in longitude.
- **Start:** in GEO at 60° E (geostationary).
- **Goal:** station in the 75° E slot ± 0.1°, e < 0.001, i < 0.1°, within a time limit.
- **Numbers:** a 15° move in 1 sidereal day costs about 2 × 41.6 m/s. Over 5 days it costs about 2 × 8 m/s. This is the fuel-versus-time trade-off the stars are about: ★★ if inside the time limit, ★★★ if Δv is within 10% of the ideal for the days used.
- **HUD:** a sub-satellite longitude readout and a drift-rate readout (deg/day), computed from `groundTrack.subSatellitePoint`.

## What the engine needs (milestone M8a, before the levels)

1. **Warp ladder:** add 10,000× on rails. Transfers last 5 h to several days, and a rails coast is O(1) per frame, so cost is no issue. The existing stop a minute before each event stays.
2. **Deep zoom stop:** add a stop past System (half-height about 5 × 10⁸ m) for 3.2's turn-around radius. The planet becomes a dot and the PiP keeps the vehicle readable.
3. **Plan autopilot:**
   - New burn points: `{kind:'periapsis'}` and `{kind:'node', which:'asc'|'desc'}`.
   - New burn direction: velocity-to-be-gained guidance `{cut:{kind:'vgo', target}}`. The engine points along v_target − v and cuts when |v_go| < ε. This flies combined plane-change burns (3.3) without a Lambert solver.
   - A cut on `inclination` for plain normal or antinormal burns, for the comparison runs in 3.3.
4. **Goal fields:**
   - `dvSpentMaxKmS` (3.2).
   - A slot goal `{type:'slot', lonDeg, lonTolDeg, eMax, incMaxDeg, withinDays}` (3.4).
   - The existing orbit goal already covers 3.1 and 3.3 (`eccentricityMax`, `inclinationDeg`, `maxBurns`).
5. **Phasing solver:** generalise `solvePhasingDv` (2.3) from "miss distance at a ground site" to "longitude at time t". It then serves both the 3.4 hint and its Δv-to-goal.
6. **KEPLER cards:** Hohmann (Δv₁, Δv₂, TOF); bi-elliptic (three vis-viva steps); plane change (the vector triangle with v₁, v₂, Δi and the law of cosines); phasing (ΔT → drift).
7. **Scene:**
   - Target-orbit circles at GEO.
   - The planned transfer ellipse, dashed: it reuses the 2.2 target-ellipse code.
   - The line of nodes for 3.3.
   - A slot marker on the equator for 3.4.

## Milestones and checks

- **M8a:** engine items 1–7 with unit tests. Kepler and rails agree with RK4. The vgo burn ends on the target velocity within 1 m/s. The phasing solver reproduces the 2.3 numbers.
- **M8b:** levels 3.1 and 3.2. Headless autopilot flights reach ★★★. Skipping the second burn fails with a clear reason. The bi-elliptic run spends less Δv than the Hohmann run.
- **M8c:** levels 3.3 and 3.4. The combined burn beats separate burns by the computed margin. The slot is reached inside the limit.
- **Each milestone:** tsc, lint, vitest, build, and a browser pass at 1440 × 900 (≥ 60 fps, < 150 draw calls).

## Decisions (2026-12-16)

- **Start in a parking orbit.** Every Act III level starts at 200 km on the Act II vehicle.
- **The Act II vehicle stays; new hardware goes on top.** The campaign-wide plan is in [campaign-plan.md](campaign-plan.md).
  - **Apogee kick motor** (3.1, 3.3): a solid stage between Stage 2 and Relay-1. Isp 292 s, 68 kN, 150 kg case, 0–2,400 kg propellant. It cannot be throttled or shut down, so the player off-loads the propellant to the Δv₂ the transfer needs. That is the rocket-equation lesson of the act.
  - **Satellite thrusters** (3.4): hydrazine monoprop on Relay-1.
- **Residual Stage 2 propellant.** A level fixes Stage 2's fill to what the ascent left (`start.upperFuelFraction`). In 3.1 it is 28%: 7.95 t of hydrolox gives about 2.65 km/s with a full kick motor on top. That covers Δv₁ (2,455 m/s) and not the whole transfer. Kerolox vac falls short of Δv₁, so the Isp choice matters too.
- **3.1 tolerances.** At GEO, 1 m/s at apoapsis moves the far apsis by about 55 km. The goal is Ap and Pe within ±500 km of 35,786 km (about ±9 m/s, ±10 kg of kick propellant). ★★★ is e < 0.002.
- **Milestone order** (replacing the M8a–c split above): M8a is the kick motor and 3.1; M8b is 3.2; M8c is 3.3; M8d is 3.4.

## As built (2026-12-16, Act III complete)

- **3.2:** the transfer planner's turn-around radius runs 20–58 r₁; Stage 2's fill is 38.5%; loss allowance 25 m/s. Deep zoom and 10,000× rails warp came with it.
- **3.3:** Stage 2 burns at the descending node (u = 180°) up to GEO apoapsis. The kick motor steers along the velocity to be gained (`cut: vgo`), its burn centred on the ascending node (u = 0), not on apoapsis: the out-of-plane swing during the turn is then symmetric and i ends within 0.01°. Above the air the steering loss counts only the in-plane misalignment; the out-of-plane part is the plane change, not a loss. The scene draws the line of nodes.
- **3.4:** the numbers in the section above were rough. Exact vis-viva costs for 15° east: 1 day 2 × 44.6 m/s, 2 days 2 × 21.8, 5 days 2 × 8.6 (T₁ = T₀(1 − Δλ/360N), T₀ the sidereal day). The satellite flies alone as a fifth stage `sat`: Relay-1 with 4 × 22 N hydrazine thrusters, Isp 220 s, 150 kg, 172.7 m/s. The player picks 1–5 days in the Design view's phasing planner; the goal allows 6 days, ±0.1°, drift ≤ 0.05°/day, e < 0.001, i < 0.1°, at most 4 burns. ★★ is within 0.03° of the slot; ★★★ is Δv within 10% of the ideal for the chosen days. The Launch view marks the slot on the GEO ring and the mission card shows longitude, drift and days.
