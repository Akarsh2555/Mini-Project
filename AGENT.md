# AGENT.md - Slotted-Line Bench Virtual Lab

Experiment: determine guide wavelength (lambda_g) and cutoff frequency (fc) of a WR-90 rectangular
waveguide on a reflex-klystron slotted-line bench. It ships to Virtual Labs as ONE static file,
`experiment/simulation/index.html`, inside a ph3-exp-template checkout.

## 1. Commands (run from the repo root)

```
npm run typecheck      tsc strict, no emit. Must be clean.
npm test               Vitest, all packages (56 tests). Must be green.
npm run mc             300 virtual students per scenario. Exits 1 if the recommended (equal-level) procedure passes < 99 %.
npm run build          Vite single-file bundle -> dist/simulation/index.html
npm run publish:vl -- <template-dir>   guarded copy into <template-dir>/experiment/simulation/
npm run ci             typecheck + test + mc + build + offline check
```

Use Node 20 or newer here. Never try to make this repo build on Node 12 or 16: the template's Node 16
workflow only wraps the committed static file and must never compile our TypeScript.

## 2. Layout and dependency direction

```
packages/core     pure physics. Imports nothing from this repo.
packages/engine   Session, MeasurementChannel, topology, FSM, verify, report. Imports core only.
packages/ui       SVG bench, knobs, CRO canvas. Imports engine and core. The only place with DOM.
experiments/cutoff-frequency/config.json   components, controls, bounds, tolerances, tasks.
tools/            publish script, virtual student, Monte Carlo, browser checks.
```

Import only through the aliases @lab/core and @lab/engine. A lower layer must never import an upper
one. If you need something from above, pass it in as a parameter.

## 3. Non-negotiable rules (each one has a test or a script that enforces it)

1. NO LOOKUP TABLES. Every number a student sees (meter, CRO, wavemeter, micrometer) is a closed-form
   function of knob positions computed by solveBench. No piecewise maps from dial value to output.
2. NO DEAD CONTROLS. Every control in config.json lists `affects`, and a test proves that moving it
   changes at least one listed output. A knob that does nothing is a bug, not a placeholder.
3. ONE SPA, ONE SESSION. All state lives in a single Session (seed + append-only event log).
   No localStorage or URL-passed state for physics, no multi-page flow. The UI calls Session methods
   and renders what Session returns; it never computes physics itself.
4. NO CDN, NO NETWORK. No remote script, stylesheet, font, image or fetch. Dependencies are bundled.
   `publish.mjs` refuses a bundle with any external URL or `<script src>`.
5. TOLERANCE-BASED CHECKING. Never compare answers as strings. verify() scores each value against
   ground truth: pass band = max(spec band, 3 x GUM-propagated uncertainty). Spec bands: lambda_g
   1.5 %, fc 2.0 %. Do not widen or narrow them without a spec change.
6. DYNAMIC REPORT. The report is built from the event log (seed, bench, observations, standing-wave
   curve, errors, hints). Never ship a pre-baked PDF or static sample numbers.
7. DETERMINISM. Same seed + same event log = same numbers = same report hash. In core and engine:
   no Math.random, no Date.now, no performance.now, no reading the DOM or environment. Noise comes
   from gaussianAt(seed, channel, eventId) (counter-based, mulberry32). Drift is a pure function of
   time that the caller passes in. Backlash state is rebuilt by replaying the log.
8. STAGES ARE DERIVED. deriveStage() computes UNASSEMBLED -> ASSEMBLED -> SOURCE_OSCILLATING ->
   WAVEMETER_TUNED -> MINIMA_LOCATED -> CALCULATED_AND_VERIFIED from live physics and the log. Never
   store a stage in a variable that something else can forget to update.
9. FAULTS HAVE PHYSICS. A loose flange gives linkOk=false (no wave). A reversed isolator gives
   about 40 dB loss. Do not special-case them in the UI.
10. NO DECORATIVE NUMBERS. If you invent a parameter, put it in config.json with a provenance note
    saying it is a placeholder. Do not hide constants inside functions.

## 4. Physics rules

- WR-90: a = 22.86 mm, b = 10.16 mm, fc = c / 2a = 6.557 GHz. lambda_g = lambda_0 / sqrt(1 - (fc/f)^2).
- Cutoff from measurement: fc = sqrt(f^2 - (c / lambda_g)^2). lambda_g = 2 x spacing of adjacent minima.
- Golden values that must never break: at 9.4 GHz lambda_g = 44.51 mm and fc = 6.557 GHz. IITR klystron
  anchor: V0 = 300 V, repeller peak at -205 V, window edges at -197 V and -215 V.
- Detector law is shared by everything that reads power: V = K * P / sqrt(1 + P / Pc).
- SI units inside core (m, Hz, V, W). Convert only at the UI edge. Name units in identifiers or
  comments (freq_Hz, lambdaG_m, x_mm).
- If a test disagrees with the code, decide which is physically right before touching either. Never
  edit a golden value to make a test pass.

## 5. Config-first workflow

Adding or changing a control, tolerance, task or component:

1. Edit experiments/cutoff-frequency/config.json (and packages/engine/config.schema.json if the
   shape changes). The `$schema` line must keep validating (Ajv test).
2. Make sure every name in `affects` is a real BenchOutputs key.
3. Implement in engine/core. The UI is generated from config: do not hard-code a knob in main.ts.
4. Add or extend tests. Run npm test.
5. Keyboard contract for every slider: arrows = step, Shift+arrows = 10 steps, PageUp/PageDown =
   pageStep, Home/End = min/max. Every control has a label and a value for assistive tech.

## 6. Adding a diagnostic hint

- Add one entry in verify.ts: a stable `code`, and a message that names the PHYSICAL cause and the
  fix (what the student did, why the number is wrong), not just "wrong".
- Add a test that triggers it and a test that a correct run does NOT trigger it.
- Run npm run mc. A correct virtual student must still show no hints for the standard procedure.
- There are 12 hints today; keep codes stable because reports reference them.

## 7. UI rules

- WCAG AA: contrast, visible focus, no information by colour alone, keyboard-only completion of the
  whole experiment.
- The CRO canvas redraws only when state or time changes; keep a 60 FPS budget. aria-live regions
  announce settled values, not every frame.
- Layout must work at 360 px wide. No horizontal page scroll.
- The page runs inside an iframe. The template appends a script tag after our markup; do not depend
  on being the last element, and do not add that script yourself.
- Bundle size budget: 400 kB. Check `npm run build` output before adding a dependency, and prefer
  writing 30 lines over adding a library. A PDF library is allowed only when bundled locally.

## 8. Testing rules

- Every bug fix starts with a failing test.
- core: golden values, laws (minima spacing = lambda_g / 2, Lorentzian width, monotonic detector),
  determinism. engine: replay, FSM transitions, topology faults, verify bands and hints, schema,
  no-dead-controls. tools: Monte Carlo and browser checks.
- Do not weaken, skip or delete a test to get green. If a test is wrong, say why in the commit.
- Randomised tests use fixed seeds. Never depend on wall-clock time.
- Before declaring a UI change done, run `node tools/filecheck.mjs` (file:// offline open) and
  `node tools/uicheck.mjs` (keyboard, CRO). Look at a screenshot; passing code is not proof the
  page looks right.

## 9. Build and publish

1. npm run ci
2. Check out ph3-exp-template next to this repo.
3. npm run publish:vl -- ../ph3-exp-template
4. Commit the changed experiment/simulation/index.html in the TEMPLATE repo.
5. The template workflow runs ph3-lab-mgmt (Node 16) and publishes build/ to gh-pages.

Only touch experiment/ (and the content pages aim, theory, procedure, quizzes) in the template.
Never edit ph3-lab-mgmt or the template's own scripts. The template's host page loads CDN assets
itself; that is outside this repo's control, so enforce "no CDN" on OUR bundle only.

## 10. Style

- TypeScript strict, noUncheckedIndexedAccess and exactOptionalPropertyTypes are on. No new `any`,
  no non-null assertion without a one-line reason, no `@ts-ignore`.
- Small pure functions, named exports, no classes in core unless they hold fixed parameters
  (ReflexKlystron, Wavemeter, SlottedLine, WaveguideDispersion do).
- Comments say why, not what. Cite the source (Pozar chapter, report section) for any equation.
- Student-facing text: plain language, SI units written out, no jargon the theory page has not
  introduced.

## 11. Ask before you do these

- Changing tolerances, the stage list, the topology order or the 12 hint codes.
- Adding a runtime dependency or any network access.
- Changing the Session event schema (old logs must still replay, or add a version field).
- Deleting or renaming anything under experiments/cutoff-frequency/.

## 12. Definition of Done

- [ ] npm run typecheck is clean and npm test is green.
- [ ] New behaviour has a test; a bug fix has a regression test.
- [ ] npm run mc still passes (equal-level procedure >= 99 %) and the correct student gets no hints.
- [ ] No new lookup table, dead control, CDN reference, Math.random or Date.now in core/engine.
- [ ] Golden values untouched. New parameters have a provenance note in config.json.
- [ ] npm run build is under 400 kB and publish.mjs accepts it.
- [ ] UI changes: keyboard-only walk-through done, screenshot reviewed at 360 px and 1280 px.
- [ ] Report still regenerates identically from the same seed and log.
- [ ] Summary of the change says what was verified and what was not.
