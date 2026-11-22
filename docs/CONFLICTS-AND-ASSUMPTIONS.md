# Document conflicts, resolutions and assumptions

Three source documents were supplied:

| # | Document | Role here |
|---|---|---|
| 1 | *Slotted-Line Bench Virtual Lab — Architecture & AGENT.md* | Primary implementation specification (build contract) |
| 2 | *Slotted-Line Bench Virtual Lab — Test Suite* | Acceptance criteria |
| 3 | *Microwave Virtual Lab Project Report* | Research foundation and evidence base |

Resolution order used throughout, as instructed: **specification → test suite → research
evidence.** Where documents 1 and 3 disagree, document 1 already contains an explicit,
evidence-cited adjudication; those eleven decisions are reproduced below because they shaped
the implementation, followed by the conflicts and ambiguities found during this build.

## A. Conflicts the architecture document already settled (implemented as decided)

| # | Conflict | Evidence | Implemented decision |
|---|---|---|---|
| 1 | The specification recreates the dead Beam Voltage knob: it gives P(V_r) with a fixed mode centre and no dependence on V₀ | Report §7.3: the legacy beam knob has no effect (user bug #19555) | `ReflexKlystron` uses the transit-time law `\|V_r\|+V₀ = K_c√V₀/(n+¾)`. V₀ moves the mode centre, the power (V₀^2.5 with a 150 V starting threshold) and the frequency (pushing, 0.2 MHz/V). Guarded by CORE-07, CORE-08 and ENG-23. |
| 2 | Vite cannot run on the template's Node 16; the specification asks for Node 12 CI | Report §6.2 (Node 12); template pins Node 16; Vite needs Node 20+ | Two-stage build. This repo bundles on Node 20+; the committed static file is wrapped by the template's own Node 16 job, which never compiles TypeScript. |
| 3 | ES-module bundles fail from `file://`, but offline autonomy is required | Spec §1 item 4 | Vite emits one **classic (IIFE)** script with CSS inlined. Verified by `tools/filecheck.mjs` (PKG-04). |
| 4 | Bench order differs: report says isolator, attenuator, wavemeter, slotted; spec says isolator, wavemeter, attenuator, slotted | Report §8.1 vs spec §3.3 | The chain is expressed as **constraints** in `config.json` (`{"anyOrder": ["wavemeter","attenuator"]}`), so both orders pass (ENG-01). |
| 5 | A linear FSM does not match real progress (a student can detune the wavemeter after reaching a stage) | Spec §3.3 | `deriveStage()` is a pure function of live physics plus the log. Nothing is latched (ENG-06). |
| 6 | Fixed tolerances ignore error propagation (δf_c/f_c ≈ 2.06 δf/f + 1.06 δλ_g/λ_g at 9.4 GHz) | Computed from spec §2.4 | Two bands: the spec's 1.5 % / 2.0 % pass band, and a gold band at 3× the GUM-propagated uncertainty (ENG-27, ENG-29). |
| 7 | Wall-clock drift and per-frame noise break grading replay | Spec §3.2; report §10 | Noise is `gaussianAt(seed, channel, eventId)`; drift is a pure function of simulated time; the session is an event log (CORE-21, CORE-23, ENG-10, ENG-24). |
| 8 | Two detector laws: spec says square law, report E2 says `V = KP/√(1+P/P_c)` | Spec §2.3; report §9.3 | One `Detector` class with the report's law; the spec's square law is its P ≪ P_c limit (CORE-18). |
| 9 | A reversed isolator "prevents propagation" — a special case in a continuous model | Spec §3.3 | Modelled as 40 dB reverse isolation; no branch in the UI (ENG-26, FI-01). |
| 10 | Noise magnitudes are placeholders; the wavemeter formula gives transmission only | Report §10; spec §2.2 | Every magnitude carries a `provenance` string in `config.json` (schema-enforced, ENG-31). The dip attenuates the wave downstream, and the drum maps to cavity frequency through a chart plus a hidden per-session calibration error. |
| 11 | Scope: the report plans five experiments in 10 weeks, the spec plans one | Report §14.2; spec §4 | Experiment E1 is built as the generic engine; E2–E5 become configuration plus a model. |

## B. Conflicts and ambiguities found while building

| # | Issue | How it was resolved |
|---|---|---|
| B1 | **Test count.** Document 2 says "56 automated tests" in its scope section, but its own tables enumerate CORE-01…24 (24) + ENG-01…32 (32) = 56, while the architecture document repeatedly says "55 tests (24 core + 31 engine)". | Followed the **test suite** (acceptance criteria): 24 + 32 = 56. The architecture document's "31 engine tests" predates ENG-32. |
| B2 | **`lambda-g-is-lambda0` hint vs. the λ_g ≤ λ₀ impossibility.** A student value exactly equal to λ₀ satisfies both `lambda-g-is-lambda0` and `lambda-g-shorter-than-lambda0`. | Both fire; they are complementary explanations and FI-13 expects both codes for that fault. |
| B3 | **`fc-is-guide-frequency` misfires.** The architecture document records that at f = √2·f_c the correct f_c equals c/λ_g, so the hint fired on 56 of 300 *correct* answers in the Monte Carlo. | Implemented with the documented guard: the hint fires only when the f_c check has already failed. |
| B4 | **MC-05 run count.** Document 2 reports 223 of 300 runs for the three-null scenario because the scripted student only scans 40–110 mm. | Kept as specified: runs that find fewer than three nulls are **skipped, not failed**, and the skip count is reported. |
| B5 | **PKG-05 to PKG-08 need external repositories** (`ph3-exp-template`, `ph3-lab-mgmt`) that are not part of this deliverable. | Reported as **blocked**, not passed. `tools/bundlecheck.mjs` runs the parts of PKG-01…03 that do not need the template, and `publish.mjs` is implemented and ready for step 3 of the publish flow. |
| B6 | **UAT-01 to UAT-10 require two human testers.** | Reported as **not executed** (human acceptance). The automated equivalents (UI-01…UI-14, FI-01…FI-14 via their mapped ENG/CORE tests) were run instead and are listed in the traceability matrix. |
| B7 | **Spec's §2.1 klystron power law vs. the anchor.** Using the transit-time law, mode n = 0 sits at −878 V, outside the −250 V supply range. | Left as the physics gives it: mode 0 is simply unreachable on this supply, which CORE-08 asserts rather than hides. |
| B8 | **`matchedLoad` reflection.** `config.json` bounds a residual |Γ| at 0.03 but neither document states its phase. | Drawn from the session seed inside the stated bound, so a matched load is realistically imperfect and still deterministic per student. |

## C. Explicit assumptions made in this prototype

1. **Placeholder parameters remain placeholders.** Every model constant that is not anchored to
   Pozar or to the IITR klystron procedure carries a `provenance` note saying so. No claim is
   made that the noise magnitudes match a particular physical bench; document 3 §10 labels them
   as placeholders and this build does the same.
2. **Simulated, not measured.** All data the student sees is computed by `solveBench`. There is
   no experimental dataset in this prototype, and none is presented as one.
3. **The Monte Carlo is a model of a student, not of a cohort.** `tools/student.ts` is a scripted
   procedure; its statistics validate the *grader*, not human performance.
4. **The report's PDF export** is implemented as a print-ready HTML view plus CSV rather than a
   bundled jsPDF binary, which keeps the single-file bundle well inside the 400 kB budget. The
   architecture document lists exactly this as the sanctioned fallback.
