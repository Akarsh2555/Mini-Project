# Procedure

Every step below can be done with the keyboard alone. On any knob: **arrow keys** step,
**Shift + arrow** steps ten times, **PageUp/PageDown** take a page step, **Home/End** go to the
limits.

## 1. Assemble the bench

1. Place the components: klystron mount, isolator, frequency meter, variable attenuator,
   slotted section, and a movable short as the termination.
2. Connect them in signal order and **bolt every flange**. An unbolted joint leaks: the bench is
   wired correctly but no power reaches the probe.
3. The isolator must come directly after the klystron. The frequency meter and the attenuator may
   be in either order between the isolator and the slotted section.

*Expected:* the task "Assemble the bench" completes and the stage becomes ASSEMBLED.

## 2. Bring the klystron into oscillation

4. Set the beam voltage to 300 V. Switch the 1 kHz square-wave modulation on.
5. Sweep the repeller voltage slowly from about −180 V to −230 V and watch the CRO. The tube
   oscillates in a window near −197 V to −215 V with a peak near −205 V.
6. Set the repeller at the peak of the mode.

*Try this:* lower the beam voltage to 250 V without touching the repeller. The power falls and
the best repeller setting moves to a **larger** magnitude — the mode has moved, because the
transit-time condition depends on the beam voltage.

## 3. Measure the operating frequency

7. Set the attenuator so the detector reads about 70 % of full scale. Adjust the probe depth and
   the detector plunger for a strong, stable reading.
8. Turn the frequency meter drum slowly until the trace **dips**. The dip must be at least 1.0 dB
   to count as a valid reading.
9. Read the drum at the centre of the dip, convert it with the printed chart, and record *f*.
10. **Detune the frequency meter** (turn the drum well away from the dip). While it is tuned it
    absorbs power and depresses the standing wave you are about to measure.

## 4. Locate successive minima

11. Move the probe carriage along the slotted section and watch the meter fall and rise.
12. Near a null the reading is flat and noisy, so do **not** simply take the lowest reading.
    Instead note the two carriage positions either side of the null where the reading is **equal**,
    and take their midpoint. This "equal-reading" method uses the steep flanks and is several
    times more precise.
13. Record at least two minima, at least 5 mm apart. **Approach every minimum from the same
    direction** — reversing the carriage brings the lead-screw backlash (about 0.02 mm) into your
    spacing.
14. Recording three minima and averaging the spacings roughly halves the scatter again.

## 5. Calculate and submit

15. Guide wavelength: λ_g = 2 × (spacing between adjacent minima). *Do not forget the factor 2.*
16. Free-space wavelength: λ₀ = c / f.
17. Cutoff frequency: f_c = √( f² − (c/λ_g)² ).
18. Enter f, λ_g and f_c and submit. The grader compares each value with the bench's hidden truth
    inside a tolerance band (λ_g 1.5 %, f_c 2.0 %, or three times the propagated uncertainty,
    whichever is wider) and explains any value that falls outside.

*Expected at 9.4 GHz:* spacing 22.26 mm, λ_g = 44.51 mm, λ₀ = 31.89 mm, f_c = 6.557 GHz.
Your bench has its own frequency drawn from your seed, so your numbers will differ.

## 6. Report

19. Download the CSV (raw observations) and the report. Both carry your seed and a hash of your
    event log, so the same session always regenerates the same report.

## Faults worth trying

| Do this | What you should see |
|---|---|
| Leave one flange unbolted | Flat trace; a message naming the joint |
| Flip the isolator | Signal drops by about 40 dB — buried in noise |
| Beam voltage below 150 V | No oscillation at all (below starting current) |
| Record a minimum with the frequency meter still on the dip | The grader raises `wavemeter-not-detuned` |
| Alternate the carriage direction between minima | The grader raises `backlash-approach` |
