import type { PracticalPresentation } from '../practical-panel';

const position = { key: 'x_mm', label: 'Probe position', unit: 'mm', digits: 2 };
const power = { key: 'meterPower_W', label: 'Calibrated meter power', unit: 'µW', scale: 1e6, digits: 3 };
const meter = { key: 'meterIndication', label: 'SWR meter indication' };
const termination = { key: 'terminationLabel', label: 'Active termination' };
const drum = { key: 'meterFrequency_Hz', label: 'Wavemeter dial frequency', unit: 'GHz', scale: 1e-9, digits: 4 };
const dip = { key: 'dip_dB', label: 'Absorption dip', unit: 'dB' };
const meterControls = ['meterPower', 'meterRange_dB', 'meterGain_dB', 'meterScale'];
const sourceControls = ['supplyOn', 'beamV', 'repellerV', 'amOn', 'attenuatorDial_dB', 'probeDepth', 'detectorPlunger_mm'];
const scan = { x: 'traceX_mm', y: 'tracePower_uW', xLabel: 'Probe position (mm)', yLabel: 'Probe power (µW)' };
const absorption = { x: 'drumTraceX_mm', y: 'drumTraceDip_dB', xLabel: 'Wavemeter drum (mm)', yLabel: 'Absorption (dB)' };

export const smithImpedancePresentation: PracticalPresentation = {
  id: 'smith-impedance',
  title: 'Unknown impedance with a Smith chart',
  description: 'Measure the standing wave of an unknown load, replace it with a reference short, and use the shift of its minimum to find the load impedance.',
  manualPages: '24–26',
  stages: [
    {
      title: 'Assemble and tune the bench',
      instructions: [
        'Place and bolt the devices in their listed order. The termination fixture contains the S-S tuner and matched load, with a selector for the reference short.',
        'Select the tuner and matched load. Switch on the beam supply and set it to 300 V. Enable 1 kHz AM, tune the repeller near −205 V, and switch on the SWR meter.',
        'Start with zero bench attenuation and the tuner retracted. Couple the probe, adjust the detector plunger, and use meter range and gain to put the signal on scale.',
      ],
      controls: [...sourceControls, 'terminationMode', 'tunerDepth_mm', 'carriage_mm', ...meterControls],
      readings: [termination, position, meter, power],
      records: [{ key: 'source', label: 'Confirm source settings' }],
      requires: ['source'],
      plot: scan,
    },
    {
      title: 'Measure the source frequency',
      instructions: [
        'Tune the wavemeter drum to the deepest absorption dip and record the dial frequency.',
        'Turn the drum away from resonance until the signal recovers, then confirm the detuned setting.',
      ],
      controls: ['wavemeterDrum_mm', ...meterControls],
      readings: [drum, dip, meter, power],
      records: [{ key: 'frequency', label: 'Record frequency at the dip' }, { key: 'detuned', label: 'Confirm the wavemeter is detuned' }],
      requires: ['frequency', 'detuned'],
      plot: absorption,
    },
    {
      title: 'Measure the unknown load',
      instructions: [
        'Keep the fixture on tuner and matched load. Set the tuner penetration to about 3–4 mm and locate a power maximum on the standing-wave plot.',
        'Put the meter on scale and record the maximum. Move the probe to the adjacent minimum and record its position and power. Keep the source, tuner, detector, bench attenuation, meter range, and meter gain fixed between readings.',
        'The meter reports calibrated power. Calculate the standing-wave ratio S as the square root of maximum power divided by minimum power.',
      ],
      controls: ['terminationMode', 'tunerDepth_mm', 'carriage_mm', 'scanWindow', ...meterControls],
      readings: [termination, position, meter, power],
      records: [{ key: 'load-max', label: 'Record load maximum' }, { key: 'load-min', label: 'Record load minimum' }],
      requires: ['load-max', 'load-min'],
      plot: scan,
    },
    {
      title: 'Locate the reference-short minima',
      instructions: [
        'Select the reference short in the termination fixture. It replaces the unknown load at the same reference plane.',
        'Find a minimum close to the unknown-load minimum and record it. Use the close-up plot and fine probe steps to locate the bottom of each dip. A true short minimum can fall below the meter range.',
        'Record the next adjacent minimum on either side. Twice the spacing between the two short minima gives the guide wavelength λg.',
      ],
      controls: ['terminationMode', 'carriage_mm', 'scanWindow', ...meterControls],
      readings: [termination, position, meter, power],
      records: [{ key: 'short-min-a', label: 'Record first short minimum' }, { key: 'short-min-b', label: 'Record adjacent short minimum' }],
      requires: ['short-min-a', 'short-min-b'],
      plot: scan,
    },
    {
      title: 'Find and check the normalized impedance',
      instructions: [
        'Subtract the load minimum position from the first short minimum position to get the signed shift d. Positive d points toward the load on the probe ruler.',
        'Enter your calculated reflection magnitude (S − 1)/(S + 1) and phase 180° + 720° × d/λg on the chart. Phase is measured counterclockwise from the positive real axis.',
        'The circle through the marker gives normalized resistance r and the arc through it gives normalized reactance x. Above the axis x is positive. Below the axis x is negative. For a precise or nonvisual result, calculate r + jx = (1 + Γ)/(1 − Γ).',
        'Enter the measured quantities and your impedance estimate in the worksheet, then check the result.',
        'Compare the normalized result with the impedance in ohms. This conversion uses the TE₁₀ wave impedance, the ratio of transverse electric to magnetic fields in the guide.',
      ],
      smithChart: true,
    },
  ],
  results: [
    { key: 'measuredFrequency_Hz', label: 'Measured source frequency', unit: 'GHz', scale: 1e-9, digits: 4 },
    { key: 'referenceImpedance_ohm', label: 'TE₁₀ wave impedance', unit: 'Ω' },
    { key: 'swr', label: 'Standing-wave ratio', digits: 3 },
    { key: 'lambdaG_mm', label: 'Guide wavelength', unit: 'mm', digits: 3 },
    { key: 'shift_mm', label: 'Signed minimum shift', unit: 'mm', digits: 3, signed: true },
    { key: 'normalizedResistance', label: 'Normalized resistance', digits: 4 },
    { key: 'normalizedReactance', label: 'Normalized reactance', digits: 4, signed: true },
    { key: 'resistance_ohm', label: 'Load resistance', unit: 'Ω', afterCheck: true },
    { key: 'reactance_ohm', label: 'Load reactance', unit: 'Ω', afterCheck: true },
  ],
};
