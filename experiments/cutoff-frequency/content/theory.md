# Theory

## 1. Modes and cutoff in a rectangular waveguide

A hollow rectangular waveguide of internal width *a* and height *b* (a > b) cannot carry a TEM
wave. It supports TE and TM modes, each with a cutoff frequency below which the field decays
instead of propagating. For the dominant TE₁₀ mode the cutoff wavelength depends only on the
broad wall:

    λ_c = 2a            f_c = c / 2a

For WR-90 (a = 22.86 mm, b = 10.16 mm) this gives **f_c = 6.557 GHz**. Between f_c and the TE₂₀
cutoff c/a = 13.11 GHz the guide is single-mode, which is why the X band (8.2–12.4 GHz) is used.

## 2. Guide wavelength

Above cutoff the phase constant is

    β = (2π/λ₀) · √(1 − (λ₀/λ_c)²)

so the wavelength measured *inside* the guide is longer than in free space:

    λ_g = λ₀ / √(1 − (f_c/f)²) = c / √(f² − f_c²)

At 9.4 GHz, λ₀ = 31.89 mm and **λ_g = 44.51 mm**. Rearranging gives the relation this
experiment uses to find the cutoff frequency from two measured quantities:

    f_c = √( f² − (c/λ_g)² )

## 3. Standing waves on a slotted line

A load with reflection coefficient Γ = |Γ|e^{jφ} sets up a standing wave. At a distance *d* from
the load plane the field magnitude is

    |V(d)| = |V_i| · |1 + Γ e^{−j2βd}|

Minima occur where φ − 2βd = −π (mod 2π), so **adjacent minima are λ_g/2 apart** — this is the
measurement at the heart of the experiment. A movable short (|Γ| = 1) gives the deepest, most
sharply defined minima, which is why it is used here rather than a matched load.

The standing-wave ratio is S = (1 + |Γ|)/(1 − |Γ|); for a short S → ∞, and in a real guide wall
loss (α ≈ 0.0127 Np/m for copper WR-90) keeps the null finite, roughly 58 dB below the
neighbouring maximum at 100 mm from the load.

## 4. The reflex klystron source

A reflex klystron oscillates only when the electron bunch returns to the gap at the right phase,
that is when the round-trip transit angle is θ = 2π(n + ¾) for integer n. For a planar repeller
the transit time scales as √V₀/(|V_r| + V₀), so the centre of mode *n* satisfies

    |V_r| + V₀ = K_c √V₀ / (n + ¾)

Consequences you can observe on the bench: lowering the beam voltage V₀ **moves** the mode to a
larger repeller magnitude, lowers the power (roughly as V₀^2.5 above the starting-current
threshold) and shifts the frequency (pushing). Within a mode, changing V_r tunes the frequency
electronically (≈ 1.5 MHz/V here). This is why the beam-voltage knob is not decoration.

## 5. The absorption frequency meter

The cavity wavemeter is a tunable resonant cavity coupled to the guide. At resonance it absorbs
power, so the detected level shows a **dip**:

    T(f) = 1 − A / (1 + 4Q_L² ((f − f_cav)/f_cav)²)

The drum reading is converted to frequency with the instrument's printed chart. Because the
cavity absorbs power, **the frequency meter must be detuned after reading f** — otherwise it
depresses the standing wave you are about to measure.

## 6. Detector law

The crystal detector is a square-law device at low power and a linear (envelope) detector when
driven hard:

    V = K·P / √(1 + P/P_c)

so V ∝ P for P ≪ P_c and V ∝ √P for P ≫ P_c. Measurements are therefore made at modest probe
power, where the meter reading is proportional to power and a null in power is a null in volts.

## 7. Uncertainty

λ_g comes from a difference of two carriage positions, so if each null is located with standard
uncertainty u(x),

    u(λ_g)/λ_g = 2√2 · u(x) / λ_g

and the cutoff frequency inherits both uncertainties with sensitivity coefficients obtained by
differentiating f_c = √(f² − (c/λ_g)²):

    δf_c/f_c = (f²/f_c²)·(δf/f) + ((c/λ_g)²/f_c²)·(δλ_g/λ_g)

At 9.4 GHz these coefficients are **2.055** and **1.055** — a 1 % error in frequency becomes a
2 % error in cutoff frequency. That amplification is the reason this lab grades against a
propagated uncertainty band rather than a fixed percentage alone.

## References

- D. M. Pozar, *Microwave Engineering*, 4th ed., ch. 3 (rectangular waveguide) and ch. 2
  (transmission lines, standing waves).
- JCGM 100:2008 (GUM), *Evaluation of measurement data — Guide to the expression of uncertainty
  in measurement*, for the propagation of uncertainty used by the grader.
