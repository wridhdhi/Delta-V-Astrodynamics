# DELTA-V phase 2 · Guided builder, visible fuel, Acts XI–XIII (levels 38–50)

Date: 2026-12-25. Base: branch `campaign-v-x` (Acts I–X, 37 levels, all built).

## Intent

Players who finish the 37-level course should be able to make real design
decisions about their rockets, and then see the same physics play out on
strange worlds. Three pieces of work serve that:

1. A **guided rocket builder** with more booster, payload and delivery options.
2. **Fuel you can see**: the liquid propellant model that already exists made
   visible, plus one physical effect it lacks (engine starvation).
3. **Thirteen new levels (38–50)** in three new acts, on other planets, moons
   and star systems with different gravities. They combine the basics of levels
   1–37 (rocket equation, staging, TWR, launch site and spin, Hohmann, windows,
   phasing, rendezvous, SOI, entry, landing). Some are playful: in one the
   rocket is about a tenth the size of its planet.

The user also asked, with this work: every level must be checked with
screenshots, and anything not rendered (planets, spacecraft) must be fixed.
A separate fix of the Act VI–X scenes is under way first (see Order).

## Goals

- The Design view walks a player through building a rocket for the mission,
  step by step, with live checks that say whether it works and why.
- New parts: boosters, payloads and delivery stages, each with a Design-view
  row, a Launch-view model, a mass and a Δv line.
- The player can see the propellant in each tank: its level, its slosh, the
  liquid floating in free fall, and why an ullage burn is needed.
- Engines starve and sputter when the liquid is not over the outlet.
- Levels 38–50, each with a headless test that flies it to ★★★ and tests that
  the wrong choice fails for the right reason.
- Every body and the spacecraft are visible in every level (screenshots).

## Non-goals

- A free-form drag-and-drop part editor with arbitrary stacking. The stage
  model stays: boosters, Stage 1, Stage 2, an upper module (kick, departure,
  lander descent, tug), and the payload/satellite.
- CFD-grade fluid simulation. The fluid model stays a reduced-order model
  (settling along the axis, a lateral pendulum per tank), extended, not replaced.
- Multiplayer, accounts, or a level editor for players.

## Anti-goals (would make it a failure even if it works)

- Faked numbers. Every HUD figure comes from the sim and carries units; every
  world is built from μ, R, spin, atmosphere and real equations.
- Breaking levels 1–37: their tests and stored ★★★ numbers must not change,
  and their Launch view must look the same (the Design view of the levels
  where the player builds the rocket gains the step flow, by design).
- A builder that just picks the answer for the player. Auto-size stays an
  option, but the guided flow explains and checks; it does not decide.
- Dropping below 60 fps or above 150 draw calls.

## Constraints

- Stack: Vite + React 18 + strict TS + Tailwind/shadcn + R3F + zustand + vitest.
  `src/sim/` pure TS, RK4 at 0.02 s. Levels are JSON in `src/game/levels/`.
- Gates per hand-off: tsc, lint (0 warnings), vitest, build, and a browser
  pass at 1440 × 900 with screenshots of every new or changed level.
- Agents: at most 3 in parallel, each in its own worktree, merged by the lead.

## Approaches considered

**Builder**

- **A. Guided flow over the existing vehicle model (chosen).** Extend
  `VehicleConfig` and the parts catalog with new options per slot. Add a step
  flow in the Design view that edits the same store the cards edit today. The
  per-act planner cards become the content of the Mission step. Keeps every
  level's vehicle exact; new parts reach every level that lists them.
- B. A modular part-graph editor (any part on any part). Needs a new stage
  model in the sim (`STAGE_IDS` is fixed today) and puts all 37 level tests at
  risk. Rejected: big rewrite, high risk, not needed for the learning goal.
- C. Presets only (pick one of six named rockets). Cheap, but the player
  learns nothing about design. Kept only as the starting point of step 1.

**Fuel**

- **A. Show the existing model and add starvation (chosen).** The sim already
  carries per-tank settling and a slosh pendulum (Abramson first mode) and an
  ullage requirement. Surface them in the UI and the 3D model; add outlet
  coverage → thrust loss.
- B. A particle (SPH) fluid per tank. Too costly at 60 fps with RK4 steps and
  warp; no extra learning value. Rejected.

**Levels** — one approach: data-driven like Acts V–X, new body records and
level JSON, logic in new files, small additive hooks in the hub files.

## Decisions (2026-12-25)

- **Where levels start (user's decision).** 47 Delivery Run, 48 Fetch,
  49 Aerocapture and 50 Grand Tour start mid-mission, where their interesting
  phase begins (as Acts V–X do), carrying the payload and delivery stage the
  player picked in the builder. The other nine (38–46) fly from the pad, or
  from the surface of their world, with the rocket the player built. No
  multi-phase mission sequencer is built.
- **Fuel scope (lead's call, from the anti-goal on levels 1–37).** The tank
  cutaway and slosh display show on every level (display only). Starvation,
  unusable residuals and the baffles part take effect only on levels that set a
  level flag (`fluid: "full"`), used by levels 38–50. Levels 1–37 keep their
  numbers.
- **Where the step flow appears (lead's call).** On every level where the
  player builds the rocket: 1.1–1.4, 10.1 and the new pad levels 38–46, and
  the payload/delivery steps for 47–50. Levels that start with a fixed vehicle
  in orbit or mid-voyage (Acts II–IX, 10.2–10.3) keep today's Design view.
- **No approval stops between steps (lead's call).** The user asked to run
  straight through; at most 3 agents in parallel.
- **The render fix blocks the levels, not the builder (lead's call).** Step 1
  (builder) may start while the render fix runs; step 3 (levels) starts after
  it is merged and builds on its body renderer.

## Design

### 1. Guided builder

Design view left column becomes a step flow (the right column keeps Δv and
the scene keeps the rocket):

```
 Mission ─ Payload ─ Delivery ─ Stage 2 ─ Stage 1 ─ Boosters ─ Review
   ✓          ✓         ●
 ┌──────────────────────────────────────────────┐
 │ Delivery · how the payload gets to its orbit │
 │ ○ Direct (Stage 2 inserts)    Δv 0 · +0 kg   │
 │ ● Kick stage (solid)          Δv 1.8 km/s    │
 │ ○ Tug (biprop, restartable)   Δv 2.4 km/s    │
 │ ○ Dispenser (3 satellites)    phasing slots  │
 │ ✓ Enough Δv for the transfer (needs 1.62)    │
 │ ✗ Liftoff T/W 0.94 on Pebble... (needs > 1)  │
 └──────────────────────────────────────────────┘
```

- Steps: Mission (the level's goal, its world: g, air, spin, and the act's
  planner card where the level has one), Payload, Delivery, Stage 2, Stage 1,
  Boosters, Review. Each step shows only the parts the level allows (the level
  JSON `hardware` list, extended) and, for each option, its mass, Δv and what it
  changes.
- Live checks per step: total Δv against the mission's need, liftoff TWR
  against the local g, each stage's TWR where it must climb, fairing/payload
  fit, and the stage the player is missing. Each check has a one-line why with
  the equation (as the breakpoint cards do).
- Free build: a toggle shows all slots at once (today's cards) for players who
  know what they want. Auto-size stays available on Stage 2/Stage 1 steps.
- New parts (numbers are the builder's to set from real-class hardware, not
  real brand names):
  - Boosters: small solid, large solid, liquid strap-on (kerolox, throttles,
    can be recovered), plus the existing standard and heavy solids.
  - Payloads: cubesat cluster, comsat, crew capsule (existing), rover,
    space telescope.
  - Delivery: direct, kick stage (existing), restartable biprop tug,
    multi-satellite dispenser (deploys several payloads into phased slots),
    lander (existing), aeroshell (existing).
- The builder reads the current world (body record) for g, air and spin, so
  TWR and Δv checks are right on Pebble, Spinner, etc.

### 2. Fuel you can see

- Vehicle card: a cutaway per liquid tank showing the fill level, the slosh
  tilt (from the pendulum state) and, in free fall, the liquid as floating
  blobs; an "ullage" badge when a relight would ingest gas.
- 3D model (Launch view, close zoom): tank sections drawn with a translucent
  band at the liquid level that tilts with slosh. Cheap geometry only.
- Sim: outlet coverage per tank from the settled position and slosh amplitude;
  when the outlet is uncovered, thrust drops and the engine sputters (with a
  restart rule as today's ullage logic). Optional anti-slosh baffles part:
  more damping, a little mass. Unusable residuals (a few tenths of a percent)
  counted honestly in Δv.
- A new breakpoint card explains slosh frequency (Abramson), settling, and why
  ullage motors exist.

### 3. Acts XI–XIII, levels 38–50 (proposed list; the builder may adjust)

Act XI · Strange Worlds

- 38 **Pebble** — a rubble-pile asteroid sized so the rocket is ~1/10 of its
  diameter (ρ ≈ 2,000 kg/m³). Escape speed `v_esc = R √(8πGρ/3)`: ≈ 0.26 m/s
  at R = 250 m. The main engine is far too much; orbit on gentle RCS.
  Gravity is no longer uniform across the rocket: model per-station gravity and
  the gravity-gradient torque honestly (the point-mass assumption breaks here).
- 39 **Spinner** — a planet near break-up spin (day of a few hours): launching
  east is nearly free, west is brutal (1.3, 1.4).
- 40 **Lead Moon** — small, dense, high g: little Δv to orbit but high TWR
  needed (1.1, staging, 10.1).
- 41 **Soup** — low g, very thick air: drag dominates the gravity turn (1.2, 4.x).
- 42 **Tidal Lock** — a moon close to its giant: a small Hill sphere, low orbits
  barely stable, landing on the near side (VI SOI, IX three-body).

Act XII · Other Suns

- 43 **Red Dwarf Hop** — compact system, transfer windows every few days (6.2).
- 44 **Wait or Burn** — miss the window: wait for the next one or pay Δv (3.1, 6.2).
- 45 **Backwards World** — retrograde spin: launch west, inclination (1.3).
- 46 **Binary Hop** — planet to planet inside a binary star system (10.2).

Act XIII · Grand Tour

- 47 **Delivery Run** — dispenser: three satellites into phased slots (3.4, 5.1).
- 48 **Fetch** — rover to a low-g moon and ascent back to an orbiter (7.x, 5.x).
- 49 **Aerocapture** — capture at a giant planet's moon through its air (4.1, 6.4).
- 50 **Grand Tour** — a multi-flyby tour that uses everything.

Each new world gets a body record (μ, R, spin, air, colour, J₂ if it matters),
and each level a headless ★★★ test plus a failing-choice test.

## Order

0. Render fix for Acts VI–X (in progress; separate agent). Every later piece
   builds on its body renderer.
1. Builder and parts (new parts are needed by the new levels).
2. Fuel visibility and starvation (touches sim, Vehicle card, rocket model).
3. Levels 38–50, in three acts (one agent per act once 1 and 2 are merged).
4. Whole-game browser pass with screenshots of all 50 levels; fix what is not
   rendered; full gates.

## Left to the builder

- Exact part numbers (masses, Isp, thrust), within real-class ranges.
- The step-flow layout details and copy, in the existing design language.
- World parameters for each new body, chosen so the level teaches its point,
  computed from real equations.
- Whether a level of the list is reshaped if its physics does not hold up
  (report the measured numbers, as Acts VIII–X did).
