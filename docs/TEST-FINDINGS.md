# Test findings: is the lab giving correct results?

Date: 2026-10-16. Everything below was executed and the output is real. The scripts are in
`tools/audit/` and the raw data in `docs/audit-output/`.

## Short answer

**Yes: the numbers are correct.** The physics agrees with an independent textbook calculation, the
lab behaves the same for 2,000 different students, a student working only through the screen gets
the right answer on six different benches, and every deliberate mistake is explained correctly.

The testing did find **two real usability/modelling problems** (F1, F2 below). Neither makes a
result wrong; both make the lab harder or odder to use than it should be.

## What was tested, and the result

| # | Test | How | Result |
|---|---|---|---|
| 1 | Project's own checks | typecheck, 56 unit tests, 1,800-student Monte Carlo | all pass; gate passed |
| 2 | **Independent physics check** | 112 comparisons against a separate Python calculation using only textbook formulas (no project code) | **112 / 112 agree** |
| 3 | **Robustness across students** | 2,000 different seeds: frequency range, mode, dial range, truth values | **0 violations**; 101 distinct bench frequencies (all 10 MHz steps from 8.8 to 9.8 GHz) |
| 4 | **Real UI as a student** | keys and buttons only, 6 benches (4 ideal, 2 realistic), then compare shown values with hidden truth | **6 / 6 graded GOLD**, 0 console errors |
| 5 | **Fault injection through the UI** | 9 deliberate mistakes + 1 correct answer | **10 / 10** gave the right explanation |
| 6 | Reproducibility | same seed + same actions in two separate browsers, compare the downloaded CSV | **byte-identical**; a different seed differs |

## 2. The physics, checked independently

The reference calculation was written from the formulas, not from the project's code:

| Quantity | Project | Independent reference |
|---|---|---|
| WR-90 cutoff f_c | 6.55714 GHz | c / 2a = 6.55714 GHz |
| λ_g at 9.4 GHz | 44.5108 mm | 44.5108 mm (book: 44.51) |
| λ_0 at 9.4 GHz | 31.8928 mm | 31.8928 mm (book: 31.89) |
| Error sensitivity (frequency, λ_g) | 2.0551, 1.0551 | 2.0551, 1.0551 (finite difference) |
| Klystron mode 2 centre at 300 V | -21.3636 V | -21.3636 V |
| Klystron mode 1 centre at 250 V | -211.0 V | -211.0 V (beam voltage really moves the mode) |
| Wavemeter dip at resonance | 2.2185 dB | -10 log10(1-0.4) = 2.2185 dB |
| Spacing of adjacent minima | 22.2554 mm | λ_g / 2 = 22.2554 mm |
| SWR 2: return loss / mismatch loss | 9.542 / 0.5115 dB | 9.542 / 0.5115 dB |
| Detector law and local exponent | matches | K P / sqrt(1 + P/Pc), 1 to 0.5 |

All 112 comparisons agree. One apparent disagreement during testing was an error in the *reference
script* (a unit slip), fixed and re-run; the project was right.

## 4. Real UI, as a student

| Seed | Profile | f shown | f truth | λ_g shown | λ_g truth | f_c shown | f_c truth | Grade |
|---|---|---|---|---|---|---|---|---|
| 39 | ideal | 9.3967 | 9.3970 | 44.520 | 44.538 | 6.5538 | 6.5571 | GOLD |
| 94 | ideal | 9.3967 | 9.3970 | 44.520 | 44.538 | 6.5538 | 6.5571 | GOLD |
| 7 | ideal | 9.6416 | 9.6415 | 42.420 | 42.413 | 6.5585 | 6.5571 | GOLD |
| 123 | ideal | 9.0315 | 9.0315 | 48.260 | 48.271 | 6.5558 | 6.5571 | GOLD |
| 4243 | realistic | 8.9443 | 8.9503 | 49.460 | 49.211 | 6.5773 | 6.5571 | GOLD |
| 98765 | realistic | 8.9170 | 8.9161 | 49.680 | 49.621 | 6.5649 | 6.5571 | GOLD |

(f and f_c in GHz, λ_g in mm.) Ideal runs are within 0.05 %; realistic within 0.51 % on λ_g and
0.31 % on f_c, comfortably inside the 1.5 % / 2.0 % bands. The truth columns also satisfy
λ_g = c / sqrt(f² - f_c²) and f_c = c / 2a to better than 0.005 %.

**UAT-08 (a 9.4 GHz bench), as read from the screen:** spacing 22.260 mm (book 22.26),
λ_g 44.520 mm (book 44.51), λ_0 31.904 mm (book 31.89), f_c 6.5538 GHz (book 6.557). The small gap
to the book is explained in F4, not a defect.

## 5. Mistakes through the UI

| Mistake | Hint shown | Right? |
|---|---|---|
| λ_g entered as the spacing (no ×2) | lambda-g-half (+ lambda-g-shorter-than-lambda0) | yes |
| λ_g doubled twice | lambda-g-double | yes |
| f_c entered as c / λ_g | fc-is-guide-frequency (+ arithmetic) | yes |
| f_c entered as the operating frequency | fc-is-f (+ arithmetic) | yes |
| λ_g typed in m, not mm | units (+ lambda-g-shorter-than-lambda0) | yes |
| f typed in MHz, not GHz | units (+ arithmetic, frequency) | yes |
| f_c does not follow from own f, λ_g | arithmetic | yes |
| λ_g shorter than free space | lambda-g-shorter-than-lambda0 | yes |
| Frequency read 3 % wrong | frequency | yes |
| **Correct answer** | none; GOLD | yes |

---

## Findings (things that are not as good as they should be)

### F1. The frequency meter cannot be tuned with the mouse at the knob's own size. Medium, usability.

The wavemeter dip is only **0.042 mm of drum wide** (Q = 2000 on a chart that moves 111 MHz per mm).
One pixel of mouse movement at the knob's edge turns the drum 0.22 mm, five times wider than the dip.

| Way of turning the dial | mm of drum per pixel | Deepest dip found | Needed |
|---|---|---|---|
| Mouse at the knob (29 px) | 0.22 | **0.13 dB** | 1.0 dB |
| Mouse pulled 60 px out | 0.106 | 0.48 dB | 1.0 dB |
| Mouse pulled 150 px out | 0.042 | 2.02 dB | 1.0 dB |
| Keyboard, 0.01 mm arrow steps | n/a | 2.11 dB | 1.0 dB |

So the frequency step is only reachable with the keyboard, or by dragging the pointer far away from
the knob, which a student won't know to do. The physics is right; the dial is just too sensitive.

*Options:* make the drum chart cover fewer MHz per mm (as a real multi-turn drum does), lower Q, or
add a fine-tune control. Q and the chart range are placeholders in `config.json`, so this is a
small, safe change. Not changed yet because it alters Monte Carlo behaviour and I'd want your OK.

### F2. The meter is overdriven 3.4× at the default setting, with no over-range indication. Medium, modelling.

With the attenuator at its default 0 dB and the plunger tuned, the detector reads about
**343 mV on a meter whose full scale is 100 mV**, for every one of 2,000 seeds. The meter just shows
the number; it never pegs. There the detector is also about 15 % off the square law (local exponent
0.86 instead of 1). The student has to raise the attenuation to get a sensible reading, and nothing
tells them to.

*Options:* clip the reading at full scale and show OVER-RANGE, and/or default the attenuator to
around 20 dB, and add one line to the procedure ("keep the reading below about 70 mV").

### F3. The dip depth wanders over a long session. Low, informational.

Klystron wander (±0.02 % ≈ ±1.9 MHz) is large next to the dip (4.7 MHz). A drum tuned once gives
2.2 dB at that moment but anywhere from **2.2 down to 0.5 dB** over 3,000 s of bench time, below the
1.0 dB needed for a valid frequency record. In practice you rarely see it because bench time only
advances 0.25 s per action, so a long session is a few minutes. Worth knowing: bench time counts
actions, not wall-clock minutes. This is the specified wander, working as intended.

### F4. The "9.4 GHz" benchmark needs the repeller at exactly -205 V. Low, informational.

On the 9.4 GHz seed the strongest meter reading was at -207 V, not -205 V, because the standing wave
at a fixed probe position shifts with frequency (1.5 MHz/V), so "maximum reading" is not exactly
"maximum power". That put the bench at 9.397 GHz and λ_g at 44.54 mm instead of 44.51. The grader
correctly used the real frequency as truth. Real benches behave the same way.

### F5. CSV layout quirks. Low, matches the specification.

Frequency rows put the frequency (GHz) in the column named `reading_mV`, and each minimum appears
twice (a `reading` row and a `minimum` row). This is what the specification's reference code and
test ENG-30 describe, so it is left as specified, but a tidier layout would help anyone opening it
in a spreadsheet.

### F6. A calculation slip inside the tolerance still grades PASS. Info, by design.

Entering f_c 1.2 % off the value that follows from your own f and λ_g shows the `arithmetic` hint
but grades PASS, because 1.2 % is inside the 2.0 % f_c band. The student is told; the grade does
not drop.

### F7. A positive repeller voltage can't be entered. Info.

The repeller control runs -250 to -10 V, as specified, so FI-04 ("positive repeller voltage gives no
oscillation") is covered only at physics level (CORE-09), not through the UI.

---

## Test-script errors made along the way (disclosed, none were project defects)

1. Reference script multiplied mm by 1000 (the "1 of 112 disagree"). Fixed; 112 / 112.
2. The seed sweep flagged 1,776 "bad" dip depths: it solved the drum for the un-wandered frequency
   and measured at the wandered one. Measured at the same instant: mean 2.205 dB (target 2.218).
3. The first mouse test pressed *outside* the knob at larger radii, so it never grabbed it. Redone
   with the knob grabbed first; the table above is the corrected one.

## Not tested

- **Human acceptance** (UAT-01 to UAT-10 with two real testers).
- **The Virtual Labs template build** (PKG-05 to PKG-08): needs the external template repositories.
- **Dragging a wire from an output port with the mouse** (click-to-click wiring was tested).
- **Real bench data**: every noise and model number not anchored to Pozar or the IITR klystron
  procedure is a labelled placeholder, so this shows the lab is *internally consistent and
  mathematically correct*, not that it matches a particular physical bench.

## Re-running

```bash
npx tsx tools/audit/dump.ts && python tools/audit/crosscheck.py     # 112 independent checks
npx tsx tools/audit/sweep.ts                                       # 2,000-seed sweep
node tools/audit/e2e.mjs                                           # real UI as a student, 6 benches
node tools/audit/faults.mjs                                        # mistakes through the UI
node tools/audit/mouse.mjs                                         # frequency-meter tuning by mouse
node tools/audit/repro.mjs                                         # report reproducibility
```

(Run `npm run build` first; the browser scripts open `dist/simulation/index.html`.)
