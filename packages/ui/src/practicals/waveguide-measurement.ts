import type { PracticalPresentation } from '../practical-panel';

export const waveguideMeasurementPresentation: PracticalPresentation = {
  id: 'waveguide-measurement',
  title: 'TE₁₀ frequency and wavelength',
  description: 'Locate two adjacent standing-wave minima in a WR-90 guide and compare the frequency calculated from their spacing with the wavemeter reading.',
  manualPages: '17–19',
  stages: [
    {
      title: 'Tune the source',
      instructions: [
        'Fit the reflecting short to the slotted line. The reflected wave forms minima that you can locate with the probe.',
        'Switch on the supply. Raise the beam voltage to 300 V and adjust the repeller around −205 V to maximize the source power in automatic mode.',
        'Enable 1 kHz square-wave AM to make the crystal detector signal visible on the AC meter and CRO. Record the working source and keep its settings fixed.',
      ],
      controls: ['supplyOn', 'beamV', 'repellerV', 'klystronMode', 'amOn'],
      readings: [
        { key: 'sourcePower_W', label: 'Source power', unit: 'mW', scale: 1000, digits: 2 },
        { key: 'beamCurrent_A', label: 'Simulated beam current', unit: 'mA', scale: 1000, digits: 2 },
        { key: 'klystronMode', label: 'Active klystron mode', digits: 0 },
      ],
      records: [{ key: 'source', label: 'Record working source' }],
      requires: ['source'],
    },
    {
      title: 'Measure frequency with the wavemeter',
      instructions: [
        'Switch on the detector meter. Move the carriage to a strong signal and adjust the probe depth and detector plunger. If the meter goes over range, lower its sensitivity or increase attenuation.',
        'Use the coarse sweep preview to estimate the drum position where the dip depth peaks. Enter a nearby position in the drum’s number field.',
        'Fine-tune with the arrow keys while watching the live dip depth. Record the wavemeter frequency at the deepest dip.',
      ],
      requires: ['frequency'],
      controls: ['wavemeterDrum_mm', 'carriage_mm', 'attenuatorDial_dB', 'probeDepth', 'detectorPlunger_mm', 'meterPower', 'meterRange_dB'],
      readings: [
        { key: 'coarseDrum_mm', label: 'Coarse tuning region', unit: 'mm', digits: 1 },
        { key: 'chartFrequency_Hz', label: 'Wavemeter chart frequency', unit: 'GHz', scale: 1e-9, digits: 4 },
        { key: 'dip_dB', label: 'Dip depth', unit: 'dB', digits: 3 },
        { key: 'meter_V', label: 'AC detector meter', unit: 'mV', scale: 1000, digits: 2 },
        { key: 'meterStatus', label: 'Meter status' },
      ],
      plot: { x: 'sweepDrum_mm', y: 'sweepDip_dB', xLabel: 'Drum position near resonance (mm)', yLabel: 'Predicted dip depth (dB)' },
      records: [{ key: 'frequency', label: 'Record frequency' }],
    },
    {
      title: 'Find adjacent minima',
      instructions: [
        'Return the wavemeter drum to zero to detune it. Set the movable short and leave it fixed while you locate both minima.',
        'Scan the carriage until the detector reading falls and rises around a minimum. Increase meter sensitivity near the dip. Use fine steps to locate and record the bottom.',
        'Continue in the same direction to the very next minimum and record it. The guide wavelength equals twice the separation.',
      ],
      requires: ['first-minimum', 'second-minimum'],
      controls: ['wavemeterDrum_mm', 'carriage_mm', 'shortPos_mm', 'attenuatorDial_dB', 'probeDepth', 'detectorPlunger_mm', 'meterPower', 'meterRange_dB'],
      readings: [
        { key: 'dip_dB', label: 'Residual wavemeter dip', unit: 'dB', digits: 3 },
        { key: 'carriage_mm', label: 'Probe position', unit: 'mm', digits: 2 },
        { key: 'meter_V', label: 'AC detector meter', unit: 'mV', scale: 1000, digits: 2 },
        { key: 'meterLevel_dB', label: 'Meter level relative to full scale', unit: 'dB', digits: 1 },
        { key: 'meterStatus', label: 'Meter status' },
      ],
      records: [
        { key: 'first-minimum', label: 'Record first minimum' },
        { key: 'second-minimum', label: 'Record next minimum' },
      ],
      plot: { x: 'sweepPosition_mm', y: 'sweepDetector_mV', xLabel: 'Probe position (mm)', yLabel: 'Detector reading (mV)' },
    },
    {
      title: 'Compare the two frequencies',
      instructions: [
        'Calculate the guide wavelength λg = 2 × |d₂ − d₁| and the cutoff wavelength λc = 2a, where a is the internal broad dimension.',
        'Calculate f = c × √(1/λg² + 1/λc²) and the free-space wavelength λ₀ = c/f. Use metres and hertz in the equations.',
        'Compare this frequency with your independent wavemeter reading. Repeat with a different source setting to check whether the two methods still agree.',
      ],
      readings: [{ key: 'broadDimension_mm', label: 'Internal broad dimension a', unit: 'mm', digits: 2 }],
    },
  ],
  results: [
    { key: 'spacing_mm', label: 'Adjacent minimum spacing', unit: 'mm', digits: 2 },
    { key: 'lambdaG_m', label: 'Guide wavelength', unit: 'mm', scale: 1000, digits: 2 },
    { key: 'lambda0_m', label: 'Free-space wavelength', unit: 'mm', scale: 1000, digits: 2 },
    { key: 'frequencyMeasured_Hz', label: 'Wavemeter frequency', unit: 'GHz', scale: 1e-9, digits: 4 },
    { key: 'frequencyCalculated_Hz', label: 'Frequency from probe spacing', unit: 'GHz', scale: 1e-9, digits: 4 },
    { key: 'frequencyError_percent', label: 'Difference relative to wavemeter', unit: '%', digits: 2 },
    { key: 'frequencyAgreement', label: 'Agreement check' },
  ],
};
