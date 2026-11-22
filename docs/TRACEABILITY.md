# Requirements traceability matrix

**Research evidence → project requirement → implementation component → test case → verification result**

Verification results are filled in from real executed output; see `docs/VERIFICATION-REPORT.md`
for the raw runs. Nothing is marked passed unless it was executed and passed.

Legend: **PASS** executed and passed · **BLOCKED** cannot execute here (missing external
resource) · **NOT RUN** requires human testers.

---

## 1. Correct physics (no textbook-only shortcuts)

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §9.1: hybrid analytic + instrument realism chosen over full-wave solve | All observable quantities from closed-form models | `packages/core/src/*` | CORE-01…19 | PASS |
| Report §9.2, Pozar ch. 3: WR-90 λ_c = 2a, f_c = c/2a = 6.557 GHz, λ_g 44.51 mm at 9.4 GHz | Golden values must never break | `waveguide.ts` | CORE-01, CORE-02 | PASS |
| Report §15 golden values; spec §2.4 | `f_c = √(f² − (c/λ_g)²)` round-trips exactly | `waveguide.cutoffFromMeasurement` | CORE-02 | PASS |
| Derived in architecture §"Physics core": δf_c/f_c = 2.055 δf/f + 1.055 δλ_g/λ_g at 9.4 GHz | Error sensitivity must be explicit, not assumed | `waveguide.sensitivity`, `fcRelUncertainty` | CORE-04, ENG-29 | PASS |
| IITR reflex-klystron procedure: peak −205 V at V₀ = 300 V, window 197–215 V | Source model anchored to a real procedure | `klystron.ts` | CORE-05, CORE-06 | PASS |
| Report §9.2: minima spaced λ_g/2; short gives the deepest nulls | Standing-wave model | `slottedline.ts` | CORE-14, CORE-16 | PASS |
| Report §9.2 validation: S = 2 ⇒ \|Γ\| = 1/3, RL 9.54 dB, ML 0.51 dB | Reflection algebra correct | `slottedline.ts` | CORE-15 | PASS |
| Report §9.3: V = KP/√(1+P/P_c), exponent 1 → ½ | One shared detector law | `detector.ts` | CORE-18, CORE-19 | PASS |
| Spec §2.2: wavemeter dip 1.5–3.0 dB | Lorentzian absorption dip, FWHM = f/Q | `wavemeter.ts` | CORE-11, CORE-12, CORE-13 | PASS |
| Architecture: copper WR-90 α ≈ 0.0127 Np/m | Wall loss lifts the null off zero, as on a real line | `slottedline.ts` | CORE-17 | PASS |

## 2. No lookup tables (legacy defect #1)

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §7.2: the reference experiment's meter is a piecewise-constant lookup on knob angle | Every value a continuous function of the knobs | `solveBench` | CORE-10 (power never steps ≥ 2 mW per 0.1 V) | PASS |
| Report §7.3 "No physical model" | No piecewise maps anywhere | all of `packages/core` | CORE-10, ENG-13…23 | PASS |

## 3. No dead controls (legacy defect #2)

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §7.3: beam voltage never changes the reading; frequency and amplitude dials locked | Every control changes the model | `config.json` `affects[]` + `solveBench` | ENG-13…ENG-22 (one per control) | PASS |
| Report §7.3, user bug #19555 | Beam voltage specifically must be live | `klystron.ts` transit-time law | CORE-07, CORE-08, ENG-23 | PASS |
| Architecture rule 2 | A control with an empty `affects` list fails the build | `config.schema.json` | ENG-31 | PASS |
| — | Every control reachable and operable from the keyboard | `packages/ui/src/knob.ts`, `main.ts` | UI-07, UI-08 | see verification report |

## 4. One session, no stray state (legacy defect #5)

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §7.3: 97 `localStorage` references passing values between 11 pages | Single SPA, one session object | `session.ts` | ENG-24 | PASS |
| Report §10: an instructor can regenerate any student's data | Same seed + same log ⇒ same numbers and same report hash | `Session.replay`, `logHash` | ENG-24, ENG-30 | PASS |
| — | No `localStorage` in the shipped bundle | build output | PKG-09 (bundle grep) | see verification report |
| — | Reset creates a new session without reloading | `main.ts` | UI-14 | see verification report |

## 5. Deterministic, replayable imperfection

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §10: seeded generator (mulberry32), seed from student ID | Counter-based noise, pure in (seed, channel, index) | `prng.ts` | CORE-20, CORE-21, CORE-22, CORE-24 | PASS |
| Spec §3.2: frequency wander ±0.02 % | Bounded drift as a function of simulated time | `makeDrift`, `MeasurementChannel` | CORE-23, ENG-12 | PASS |
| Report §10 / spec §3.2: detector noise 1 % multiplicative, 0.5 % of full scale additive | Reading noise tied to the causing event | `channel.readMeter` | ENG-10, ENG-11 | PASS |
| Spec §3.2: carriage backlash ±0.02 mm, vernier 0.01 mm | Backlash on reversal; 0.01 mm quantisation | `Carriage` | ENG-08, ENG-09 | PASS |
| Report §10: calibration error fixed per session | Wavemeter ±0.1 %, attenuator ±2 % of dial | `MeasurementChannel` | ENG-10, ENG-31 (provenance) | PASS |
| Report §10: one Ideal/Realistic switch | Ideal zeroes the channel but keeps per-student setup | `channelConfig` | ENG-10, ENG-12, UI-10 | PASS (engine); UI see report |

## 6. Bench assembly and progress

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §8.1 vs spec §3.3 (order conflict) | Chain defined as constraints with a swappable group | `topology.ts` + `config.json` | ENG-01 | PASS |
| Spec §3.3 | Wrong order and missing parts explained physically, never "wrong" | `topology.ts` `why` map | ENG-02, ENG-05 | PASS |
| Spec §3.3 | Loose flange is a warning with no power, not a topology error | `topology.ts`, `linkOk` | ENG-03, ENG-26 | PASS |
| — | Branch, cycle, open end, two sources all diagnosed | `validateTopology` | ENG-04 | PASS |
| Spec §3.3: six stages | Stages derived from live physics and the log, never latched | `fsm.ts` | ENG-06 | PASS |
| Architecture: actions gated by physics, not by stage | Cannot record with the source off; cannot submit without a frequency record | `allowedActions` | ENG-07 | PASS |

## 7. Faults have physics (no special cases)

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Spec §3.3: reversed isolator "prevents propagation" | Modelled as 40 dB reverse isolation | `passives.ts` | ENG-26, FI-01 | PASS |
| Spec §3.3 | Unbolted flange delivers zero power | `solveBench` `linkOk` | ENG-03, ENG-26, FI-02 | PASS |
| Transit-time law | Beam below the starting-current threshold cannot oscillate | `klystron.gate` | CORE-08, CORE-09, FI-03, FI-04 | PASS |

## 8. Tolerance-based grading with reasons (legacy defect #3)

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §7.3: exact-match validation, partly buggy (`b>=170 \|\| b<=180` always true) | Never compare answers as strings | `verify.ts` | ENG-27 | PASS |
| Spec: λ_g 1.5 %, f_c 2.0 % | Pass band = max(spec band, 3σ gold band) | `verify.ts` | ENG-27, ENG-29 | PASS |
| GUM (JCGM 100:2008) + architecture budget | u(λ_g)/λ_g = 2√2·u(x)/λ_g; u(f_c) from the sensitivity coefficients | `uncertaintyBudget` | ENG-29 | PASS |
| Architecture hint catalogue (12 codes) | Every hint names a physical cause and a fix | `verify.ts` | ENG-28, ENG-32, FI-05…FI-14 | PASS |
| Architecture: the `fc-is-guide-frequency` misfire at f = √2·f_c | That hint fires only after the f_c check has failed | `verify.ts` | ENG-32 | PASS |
| Architecture Monte Carlo | A competent procedure passes ≥ 99 % | `tools/student.ts`, `tools/montecarlo.ts` | MC-01…MC-06 | see verification report |

## 9. Dynamic report (legacy defect #4)

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §7.3: "Print" opens a pre-made `Experiment7.pdf`, not the student's table | Report is a pure function of the session | `report.ts` `buildReport` | ENG-30 | PASS |
| — | CSV export of the student's own observations | `toCsv` | ENG-30 | PASS |
| — | Integrity tag over the event log | `cyrb53`, `logHash` | ENG-30 | PASS |
| — | Report reachable from the UI | `main.ts` export actions | UAT-09 equivalent in UI checks | see verification report |

## 10. Offline, no CDN (legacy defect #9)

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §7.3: about 80 CDN references in the reference experiment | No remote script, style, font or fetch | Vite single-file build | PKG-01, PKG-02 | see verification report |
| Spec §1 item 4 | Opens from `file://` with zero network attempts | bundle | PKG-04 | see verification report |
| Architecture: 400 kB budget | Bundle size within budget | build | PKG-03 | see verification report |
| Architecture §"Two-stage build" | Guarded publish into the Virtual Labs template | `tools/publish/publish.mjs` | PKG-05…PKG-08 | BLOCKED (external repos) |

## 11. Accessibility (legacy defect #10)

| Research evidence | Requirement | Component | Test | Result |
|---|---|---|---|---|
| Report §7.3: mouse-only drag and knobs; reset reloads the page | Keyboard-operable everything; proper reset | `knob.ts`, `main.ts` | UI-01…UI-04, UI-07, UI-14 | see verification report |
| Architecture §"Accessibility, performance and mobile rules" | WCAG AA contrast, named controls, polite live region | `styles.css`, `main.ts` | UI-12 | see verification report |
| Architecture: layout works at 360 px | No horizontal scroll at three viewports | `styles.css` | UI-13 | see verification report |
| Architecture: 60 FPS CRO budget | One rAF loop, redraw only on change | `cro.ts`, `main.ts` | UI-05 | see verification report |

## 12. Human acceptance

| Requirement | Test | Result |
|---|---|---|
| A student who has not seen the code finishes the experiment keyboard-only | UAT-01…UAT-10 | NOT RUN (requires two human testers; the automated equivalents UI-01…UI-14 and FI-01…FI-14 were executed) |
