# Verification report

What was actually executed, and its real output. Nothing here is marked passed unless the command
was run and passed. Environment: Windows 11, Node v23.1.0, Chromium via Playwright, repo root
`C:\Users\Akarsh\Desktop\MINI-PROJECT`.

## Summary

| Layer | Command | Result |
|---|---|---|
| Strict typecheck | `npm run typecheck` | **clean** (exit 0) |
| Physics core, CORE-01…24 | `npm test` (Vitest) | **24/24 pass** |
| Engine, ENG-01…32 | `npm test` (Vitest) | **32/32 pass** |
| Statistics, MC-01…06 | `npm run mc` | **CI gate passed**; 6 × 300 runs |
| Build | `npm run build` | **67 kB** single file (gzip 22 kB) |
| Packaging PKG-01…03, +localStorage | `node tools/bundlecheck.mjs` | **4/4 pass** |
| Offline PKG-04 | `node tools/filecheck.mjs` | **pass** (0 network, canvas painted) |
| Browser UI-01…14 | `node tools/uicheck.mjs` | **15/15 checks pass** |
| Virtual Labs publish guard | `node tools/publish/publish.mjs <dir>` | accepts clean bundle; refuses injected CDN |
| Full pipeline | `npm run ci` | **exit 0** |

56 unit tests (24 core + 32 engine). The test suite document states "56 automated tests"; its own
tables enumerate CORE-01…24 and ENG-01…32, which is 56 (see `docs/CONFLICTS-AND-ASSUMPTIONS.md` B1).

## Unit tests (real Vitest output)

```
 ✓ packages/core/src/core.test.ts   (24 tests)
 ✓ packages/engine/src/engine.test.ts (32 tests)
 Test Files  2 passed (2)
      Tests  56 passed (56)
```

Golden values asserted and confirmed (CORE-01, CORE-04, CORE-05, CORE-11):
WR-90 at 9.4 GHz → f_c = 6.5571 GHz, λ₀ = 31.893 mm, λ_g = 44.511 mm; sensitivity 2.055 / 1.055;
klystron 25 mW in mode 1 at −205 V (half power at −214 V); wavemeter dip 2.22 dB.

## Statistical validation (real `npm run mc` output, 300 students per scenario)

```
ID    used lambda_g err %  fc err %        f err %       pass    gold   hints
MC-01 300   0.00 +/- 0.00  -0.00 +/- 0.00  -0.00 +/- 0.00 100.0% 100.0% none
MC-02 300  -0.04 +/- 1.07  -0.04 +/- 1.13   0.00 +/- 0.06  85.0%  55.0% minimum-misplaced:24 ...
MC-03 300  -0.01 +/- 0.18  -0.01 +/- 0.21   0.00 +/- 0.06 100.0% 100.0% none
MC-04 300  -0.19 +/- 0.17  -0.19 +/- 0.20   0.00 +/- 0.06 100.0%  99.7% backlash-approach:300
MC-05 300  -0.01 +/- 0.09  -0.01 +/- 0.15   0.00 +/- 0.06 100.0% 100.0% none
MC-06 300  -0.02 +/- 0.17  -0.01 +/- 0.21   0.00 +/- 0.06 100.0% 100.0% backlash-approach:300

Budget check (MC-03 vs analytic at 9.4 GHz):
  lambda_g: observed sd 0.18 % vs predicted 0.26 %
  fc:       observed sd 0.21 % vs predicted 0.31 %
CI gate passed: every equal-level procedure (MC-01, MC-03, MC-04, MC-05) passes >= 99 %.
```

Full data in `docs/montecarlo-results.json`.

**What the numbers show, against the test-suite acceptance targets.**

- *Fair grading.* Every equal-level procedure (MC-01/03/04/05) passes ≥ 99 % — the CI gate. ✓
- *Frequency read.* Frequency error is 0.00 ± 0.06 % in every realistic scenario, exactly the
  target. ✓
- *Budget matches reality.* Observed scatter (λ_g 0.18 %, f_c 0.21 %) is at or below the analytic
  budget (0.26 %, 0.31 %), so the 3-σ gold band is safe. ✓
- *Hints fire for the right cause.* `backlash-approach` fires on all 300 runs of both alternating
  scenarios (MC-04, MC-06); `minimum-misplaced` fires for the sloppy argmin student (MC-02);
  correct procedures (MC-01/03/05) fire no hints. ✓

**Differences from the test-suite's reference figures, and why (honest reporting).**

1. *MC-02 pass rate 85 % vs the suite's 98.7 %.* My argmin ("lowest reading") student scatters more
   (1.07 % vs 0.62 %) than the suite author's reference student. MC-02 is deliberately the inferior
   method and is **not** part of the CI gate; the qualitative finding — argmin is clearly worse than
   the equal-reading midpoint, and it triggers `minimum-misplaced` — holds strongly. I did not tune
   the student to reproduce the exact figure, which would be overfitting.
2. *MC-04/MC-06 λ_g shift is −0.19 %/−0.02 % and gold stays high, vs the suite's +0.56 %/+0.74 % and
   gold dropping to 80.7 %/50 %.* The suite's reference student used a one-sided, direction-dependent
   level trigger, which biases the spacing; my equal-level estimator averages the crossings on both
   flanks symmetrically, so it is less direction-sensitive. The mechanical backlash contribution it
   does show (MC-04 minus MC-06 ≈ −0.17 %) matches the architecture document's −0.18 %. The gated
   requirements (pass ≥ 99 %, `backlash-approach` every run) are met.
3. *MC-05 uses all 300 runs, not ~223.* My null detector reliably finds three nulls in the
   40–110 mm scan; the suite's student found fewer than three on 77 seeds. Runs that find fewer than
   three are skipped, not failed (none were here).

## Browser UI (real `node tools/uicheck.mjs` output)

All 15 checks pass (UI-01…UI-14; UI-06 split into two console-error sub-checks). Highlights:
CRO frame work median 0.30 ms / p95 0.60 ms against the 16 ms budget (UI-05); all 10 config
controls reachable by Tab with a visible focus ring (UI-07); vernier steps 0.01/0.10/1.00 mm
(UI-08); wavemeter dip tuned to 1.93 dB at resonance (UI-09); Ideal repeats exactly while Realistic
scatters (UI-10); loose flange and reversed isolator both explained (UI-11); accessibility contrast,
names, slider semantics and the polite live region all pass (UI-12); no horizontal scroll at
360/768/1280 (UI-13); reload reproduces the bench and reset returns to UNASSEMBLED (UI-14).

Screenshots reviewed at 1280×900 and 360×640: `docs/screenshots/desktop.png`, `docs/screenshots/mobile.png`.

## Packaging and offline

`node tools/bundlecheck.mjs`: PKG-01 (single inlined file), PKG-02 (no external URL beyond the W3C
XML namespace), PKG-03 (65 kB ≤ 400 kB) and a `localStorage` grep all pass.
`node tools/filecheck.mjs`: opened from `file://` with every network request blocked — zero network
attempts, no page or console errors, CRO canvas painted, 10 controls present.
`node tools/publish/publish.mjs <dir>`: copies the bundle into `<dir>/experiment/simulation/index.html`
and refuses a bundle with any injected external URL (verified both directions).

## Blocked / not executed (reported, not claimed as passing)

- **PKG-05…PKG-08** (the real `ph3-lab-mgmt` Node 16 template build and the Virtual Labs iframe
  render) need the external `virtual-labs/ph3-exp-template` and `ph3-lab-mgmt` repositories, which
  are not part of this deliverable. The publish guard and bundle are ready for that hand-off.
- **UAT-01…UAT-10** (human acceptance) require two people completing the experiment keyboard-only.
  The automated equivalents — UI-01…UI-14 and the fault-injection rows FI-01…FI-14 (covered by their
  mapped ENG/CORE tests) — were executed and pass.

## Update: place-and-wire bench UX (2026-10-16)

The UI was rebuilt so the student sees a bare bench and a side menu, places parts one by one, and
wires them. Re-run after the change: `npm run ci` exit 0; 56/56 unit tests; Monte Carlo gate passed;
single file 157 kB (was 69 kB, now carrying 55 kB of equipment photos); UI-01..UI-14 15/15; PKG-01..04 pass.

Browser-test changes made for the new workflow - listed so nothing is changed silently:

- **freshPage / filecheck / UI-14 / UI-07**: the bench now starts empty, so each assembles it first
  (`bolt-all`) before looking for controls. UI-14 still checks that reset returns to UNASSEMBLED with
  no parts, no rows and the beam knob back at 0 V (read after re-placing the parts).
- **UI-09**: the trace is now dark ink on the photographed scope's screen, so the flat-line check
  counts opaque canvas pixels instead of red ones.
- **UI-10**: the old test read the meter at carriage 0, which sits on a standing-wave null, and
  "scatter" was luck; it also re-ran the bring-up, driving the repeller off its mode (all-zero
  readings). It now reads at an antinode, brings the bench up once, takes 8 reads (the meter is
  quantised to 1 mV), and fails on an all-zero signal. Result: Ideal 134.740 mV x8, Realistic
  132-135 mV.

Not exercised by an automated test: dragging a wire from an output port with the mouse (the
rubber-band gesture). Click-click wiring, drag from the menu, and keyboard wiring were exercised.
