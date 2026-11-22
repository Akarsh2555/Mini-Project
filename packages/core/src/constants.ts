/** Physical and waveguide constants. SI units throughout the core (m, Hz, V, W). */

/** Speed of light in vacuum, exact by SI definition. */
export const C0 = 299_792_458;

/** WR-90 X-band rectangular waveguide internal dimensions (Pozar, Microwave Engineering, App. I). */
export const WR90 = { a_m: 22.86e-3, b_m: 10.16e-3 } as const;

export const TWO_PI = 2 * Math.PI;
