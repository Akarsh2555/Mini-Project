# Manual test guide

Every number below was produced by following these exact steps with real clicks and key presses
(Realistic profile, the default bench). Your readings can differ by about 1 mV because the
Realistic meter is noisy and rounds to 1 mV.

## How to open the lab

| Way | Steps |
|---|---|
| **Easiest (no server)** | Double-click `dist\simulation\index.html`. It is one offline file. If `dist` is missing, run `npm run build` first. |
| **Dev server** | In a terminal in the project folder run `npm run dev`, then open **http://localhost:5173** |
| First time only | `npm install` |

The page always opens with the **same bench** (seed `1301054341`, shown in the header), so the
answers below are the same every time. Add `?seed=7` to the address (dev server) to get a
different student's bench.

## How the controls work

Click a knob once to select it, then use the keyboard (dragging with the mouse also works for
coarse settings):

| Key | Does |
|---|---|
| ← / → (or ↓ / ↑) | one fine step |
| Shift + arrow | ten fine steps |
| PageUp / PageDown | one big step |
| Home / End | minimum / maximum |

| Knob | Fine step | Big step | Range |
|---|---|---|---|
| Beam voltage | 1 V | 10 V | 0 to 300 V |
| Repeller voltage | 0.5 V | 5 V | -250 to -10 V |
| Frequency meter drum | 0.01 mm (Shift: 0.1) | 0.5 mm | 0 to 40 mm |
| Attenuation | 0.5 dB | 5 dB | 0 to 50 dB |
| Probe carriage | 0.01 mm (Shift: 0.1) | 1 mm | 0 to 150 mm |
| Detector plunger | 0.01 mm | 1 mm | 0 to 30 mm |

---

## Part 1. Start: the empty bench

You should see a bare bench with the oscilloscope at the right end, the equipment menu on the left,
**Stage: UNASSEMBLED** (top right), a diagnostics line "Place the parts, connect them in order…",
and a green hint line telling you what to do first.

## Part 2. Build the bench

1. In the menu click, **in this order**: Klystron mount, Isolator, Frequency meter, Variable
   attenuator, Slotted section, Movable short. (You can also drag a menu entry onto the table.)
   - Each part appears on the table and its menu entry shows ✓.
   - The red diagnostics box says: *"The isolator is on the bench but is not connected after klystron…"*
2. **Wire them.** Click the small **orange** circle on the right of the klystron, then the small
   **green** circle on the left of the isolator. A cable appears with a red "!" joint.
   Repeat for isolator → frequency meter → attenuator → slotted section → short (5 cables).
3. Click **Check connections**. Expected: *"The order is right, but at least one flange is still loose…"*
4. Click each red "!" joint. It turns green with a ✓ (bolted).
5. Click **Check connections** again. Expected: *"Connections are correct: Klystron mount → Isolator →
   Frequency meter → Variable attenuator → Slotted section → Movable short."*
   **Stage becomes ASSEMBLED.** Instrument panels for each part appear under the bench.

Shortcut for later: **Quick assemble (demo)** does all of Part 2 in one click.

## Part 3. Start the klystron

1. **Beam voltage**: click the knob, press **End** → 300 V.
2. Click the **1 kHz square-wave AM** switch → ON (the scope shows a square wave).
3. **Repeller voltage**: click the knob, press **Home** (-250 V), then press **PageUp** one at a
   time (5 V each) and watch the **SOURCE POWER** LED:

   | Repeller | -230 | -220 | -215 | -210 | **-205** | -200 | -195 | -190 | -180 |
   |---|---|---|---|---|---|---|---|---|---|
   | Power (mW) | 0.1 | 3.6 | 10.6 | 20.2 | **25.0** | 20.2 | 10.6 | 3.6 | 0.1 |

   Peak at **-205 V, 25.0 mW**. There is also a smaller second mode near -21 V (about 8 mW at -25 V,
   14 mW at -20 V). **Stage becomes SOURCE_OSCILLATING.**
4. Set the repeller back to exactly **-205.0 V** (Home, then PageUp 9 times).
5. **Beam voltage really matters** (the legacy lab's bug): set beam to 250 V (PageDown ×5). At -205 V
   the power falls to about **9.1 mW**. Now press ← 12 times to reach -211 V: power rises to about
   **13.1 mW**, so the best repeller setting moved. Restore 300 V and -205 V.
6. Set beam to 130 V: power **0.0** and the stage drops back to ASSEMBLED (below the starting
   current). Restore 300 V.

## Part 4. Probe, detector and level

1. **Probe carriage**: click the knob, press Home, then PageUp repeatedly and watch the **DETECTOR**
   LED. Expected (before tuning anything):

   | Carriage (mm) | 26.5 | 38.9 | 51.3 | 63.7 | 76.1 | 88.5 | 100.9 | 113.2 |
   |---|---|---|---|---|---|---|---|---|
   | Detector (mV) | ~0 | ~135 | ~1 | ~134 | ~0 | ~134 | ~1 | ~136 |

   Deep minima every **24.8 mm** (that is λ_g / 2).
2. Park the probe at an antinode: **113.2 mm** (Home, PageUp ×113, → ×20).
3. **Detector plunger**: Home, then PageUp: the reading climbs from ~137 mV (0 mm) to a peak of about
   **348 mV near 10 mm**. Leave it at about 10.2 mm (Home, PageUp ×10, → ×18).
4. **Attenuation**: set **7.5 dB** (Home, PageUp ×1, → ×5). The reading falls to about **68 mV**.

## Part 5. Measure the frequency

1. **Frequency meter drum**: click the knob, Home, then PageUp ×12 → 6.00 mm.
2. Press **Shift + →** repeatedly (0.1 mm each) and watch **WAVEMETER DIP (dB)**:

   | Drum (mm) | 6.00 | 6.10 | 6.20 | 6.30 |
   |---|---|---|---|---|
   | Dip (dB) | 0.02 | 0.13 | 0.50 | 0.04 |

   The dip is very narrow. Now use single **←/→** steps (0.01 mm) between 6.10 and 6.25 to find the
   maximum: about **2.2 dB at 6.16 mm**. The DETECTOR falls from 68 mV to about 41 mV.
   (Use the keyboard here: see "Known quirks".)
3. Click **Record frequency**. A row appears: *frequency, 6.16 mm, 8.9125 GHz, dip about 2 dB.*
   **Stage becomes WAVEMETER_TUNED.**
4. **Detune the meter**: press Home on the drum (0 mm). It must not be left on the dip while you
   measure minima.

## Part 6. Find two minima

1. Go to the null near **51.3 mm**. The bottom is flat (the reading sits at 0 to 2 mV across about
   ±1 mm), so **don't pick the lowest reading**. Use the equal-reading method: move left until the
   DETECTOR reads about **20 mV** (roughly 46.8 mm), note it; move right until it reads 20 mV again
   (roughly 55.8 mm); the **midpoint** is the null (about 51.3 mm).
2. Approach the null **from below, always increasing the carriage reading**, set the carriage to the
   midpoint, and click **Record minimum**.
3. Repeat for the next null near **76.1 mm** (20 mV points at roughly 71.5 and 80.6 mm), again from
   below. **Stage becomes MINIMA_LOCATED** after two minima at least 5 mm apart.

## Part 7. Calculate and submit

With the values above (yours will differ slightly):

| Quantity | How | Example |
|---|---|---|
| spacing | 76.1 − 51.3 | 24.8 mm |
| λ_g | 2 × spacing | 49.6 mm |
| λ_0 | c / f = 299.79 / 8.9125 | 33.64 mm |
| f_c | √( f² − (c/λ_g)² ) | 6.550 GHz |

Type f = 8.9125 (GHz), λ_g = 49.6 (mm), f_c = 6.550 (GHz) and click **Submit**.

Expected: **GOLD**; table rows frequency about -0.08 %, λ_g +0.04 %, f_c -0.11 %; no hints;
**Stage CALCULATED_AND_VERIFIED**; the standing-wave plot now shows the model curve through your
points. (Answer key: f = 8.920 GHz, λ_g = 49.57 mm, f_c = 6.557 GHz.)

Click **Download CSV** and **Report (print)** to check the exports (seed, bench, observations,
calculated values, errors).

---

## Part 8. Fault and error tests (try each, then undo)

| Do this | Expect |
|---|---|
| Click a green joint (unbolt it) | DETECTOR drops to ~0; *"The flange between klystron and isolator is not bolted: the joint leaks…"*; stage falls to UNASSEMBLED. Click it again to restore. |
| Turn **Isolator flipped** ON | DETECTOR 69 → ~0 mV (about 40 dB loss); an Info message says the isolator is reversed. |
| **Reset**, then build with the frequency meter before the isolator | Error: *"Expected the isolator here, found the wavemeter. The isolator must follow the klystron directly: it stops reflected power pulling the oscillator frequency."* |
| Submit **λ_g = 24.8** (the spacing, no ×2) | FAIL; hint `lambda-g-half` (plus `lambda-g-shorter-than-lambda0`). |
| Submit f_c = c / λ_g (about 6.04) | hint `fc-is-guide-frequency`. |
| Submit f_c = f | hint `fc-is-f`. |
| Submit λ_g = 0.0496 (metres typed as mm) | hint `units`. |
| Record a minimum while the frequency meter is still on the dip, then submit | hint `wavemeter-not-detuned`. |
| Approach the two nulls from opposite directions, then submit | hint `backlash-approach`. |
| Click **Ideal** | readings become exact and repeat identically; **Realistic** adds noise and 1 mV rounding. |
| Click **Reset** | all parts removed, UNASSEMBLED, tasks cleared. |
| Reload the page | same bench, same seed in the header. |
| Open with `?seed=7` (dev server) | a different bench: frequency about 9.64 GHz, λ_g about 42.4 mm. |

## Part 9. Quality checks

- **Keyboard only:** press Tab through the whole page. Focus is always visible. To wire without a
  mouse: Tab to an output port, press Enter, Tab to the next part's input port, press Enter. A joint:
  Enter toggles bolt, Delete removes the cable. A part: ← / → moves it, Delete removes it.
- **Offline:** open `dist\simulation\index.html` with the internet off. Everything still works.
- **Small screen:** narrow the window to about 360 px. No sideways scrolling; the bench shrinks.

## Known quirks (so you don't mistake them for new bugs)

1. **Frequency meter is hard to tune with the mouse.** The dip is only about 0.04 mm wide, so use the
   keyboard (Shift+arrows, then single arrows). This is finding F1 in `docs/TEST-FINDINGS.md`.
2. **At 0 dB attenuation the meter reads about 348 mV on a 100 mV scale** and doesn't show
   over-range. Raise the attenuation as in Part 4. This is finding F2.
3. **A second klystron mode exists near -21 V** (about 14 mW). It's physics, not a fault.
4. **The null bottom is flat.** That's why the equal-reading method matters.
5. The **Realistic** meter shows whole millivolts and varies by about 1 mV between readings.
