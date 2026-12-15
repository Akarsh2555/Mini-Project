import type { PracticalPresentation } from '../practical-panel';

const position = { key: 'x_mm', label: 'Probe position', unit: 'mm', digits: 2 };
const probePower = { key: 'meterPower_W', label: 'Calibrated SWR meter power', unit: 'µW', scale: 1e6, digits: 3 };
const meter = { key: 'meterIndication', label: 'SWR meter indication' };
const detector = { key: 'detectorV_V', label: 'Detector output', unit: 'mV', scale: 1e3, digits: 2 };
const drum = { key: 'meterFrequency_Hz', label: 'Wavemeter dial frequency', unit: 'GHz', scale: 1e-9, digits: 4 };
const dip = { key: 'dip_dB', label: 'Absorption dip', unit: 'dB', digits: 2 };
const doubleTarget = { key: 'doubleTarget_W', label: 'Double-power target', unit: 'µW', scale: 1e6, digits: 3 };
const scan = { x: 'traceX_mm', y: 'tracePower_uW', xLabel: 'Probe position (mm)', yLabel: 'Calibrated probe power (µW)' };
const cavityScan = { x: 'drumTraceX_mm', y: 'drumTraceDip_dB', xLabel: 'Wavemeter drum (mm)', yLabel: 'Absorption (dB)' };
const meterControls = ['meterPower', 'meterRange_dB', 'meterGain_dB', 'meterScale'];

export const swrReflectionPresentation: PracticalPresentation = {
  id: 'swr-reflection',
  title: 'Standing-wave ratio and reflection coefficient',
  description: 'Use a slotted line and an adjustable tuner to measure standing-wave ratio by the direct and double-minimum methods.',
  manualPages: '20–23',
  stages: [
    {
      title: 'Prepare the source and load',
      instructions: [
        'Connect the klystron, isolator, wavemeter, attenuator, slotted line, S-S tuner, and matched load. The detector on the probe supplies the SWR meter.',
        'Switch on the beam supply, raise the voltage to 300 V and tune the repeller near −205 V. Use 1 kHz AM and switch on the SWR meter. Start with zero bench attenuation and tuner penetration.',
        'Adjust the detector plunger to maximize its output. Use the meter range and gain to bring the reading on scale. A retracted tuner with a matched load gives a flat trace in this idealized lossless line.',
      ],
      controls: ['supplyOn', 'beamV', 'repellerV', 'amOn', 'attenuatorDial_dB', 'probeDepth', 'detectorPlunger_mm', 'carriage_mm', 'tunerDepth_mm', ...meterControls],
      readings: [{ key: 'power_W', label: 'Klystron output', unit: 'mW', scale: 1000, digits: 2 }, { key: 'current_A', label: 'Beam current', unit: 'mA', scale: 1000, digits: 2 }, position, detector, meter, probePower],
      records: [{ key: 'source', label: 'Confirm source settings' }],
      requires: ['source'],
      plot: scan,
    },
    {
      title: 'Measure the source frequency',
      instructions: [
        'Find the peak on the absorption plot and set the drum near that position. Fine-tune the drum until the SWR meter signal is smallest and the absorption is deepest.',
        'Record the dial frequency at the dip. The cavity absorbs energy when its resonance matches the microwave source.',
        'Move the drum away from the dip, for example to 0 mm, until the meter signal recovers. Record the detuned condition with the rest of the bench fixed before measuring SWR.',
      ],
      controls: ['wavemeterDrum_mm', ...meterControls],
      readings: [drum, dip, meter, probePower],
      records: [{ key: 'frequency', label: 'Record frequency at the dip' }, { key: 'detuned', label: 'Confirm the wavemeter is detuned' }],
      requires: ['frequency', 'detuned'],
      plot: cavityScan,
    },
    {
      title: 'Measure low SWR directly',
      instructions: [
        'Increase tuner penetration slightly, for example to 1.0 mm. Use the trace to move the probe to a power maximum and record it.',
        'In dB mode, use meter range and gain to bring the maximum close to 0 dB without overloading. At the nearby minimum you can read the approximate SWR directly by switching the meter display to SWR.',
        'Record the minimum with the tuner, source, wavemeter, bench attenuation and probe settings fixed. The captured calibrated power accounts for the gain setting.',
        'Because the meter displays calibrated power, use S = √(Pmax/Pmin). Calculate the reflection magnitude as |Γ| = (S−1)/(S+1).',
      ],
      controls: ['tunerDepth_mm', 'carriage_mm', ...meterControls],
      readings: [position, meter, probePower],
      records: [{ key: 'low-max', label: 'Record low-SWR maximum' }, { key: 'low-min', label: 'Record low-SWR minimum' }],
      requires: ['low-max', 'low-min'],
      plot: scan,
    },
    {
      title: 'Compare a larger mismatch',
      instructions: [
        'Increase the tuner penetration, for example to 1.8 mm. Changing it can shift the extrema as well as change their heights.',
        'Find and record a new maximum and minimum. Keep tuner penetration fixed between the two readings. Compare the calculated SWR and reflection magnitude with your first measurements.',
      ],
      controls: ['tunerDepth_mm', 'carriage_mm', ...meterControls],
      readings: [position, meter, probePower],
      records: [{ key: 'medium-max', label: 'Record medium-SWR maximum' }, { key: 'medium-min', label: 'Record medium-SWR minimum' }],
      requires: ['medium-max', 'medium-min'],
      plot: scan,
    },
    {
      title: 'Locate two adjacent high-SWR minima',
      instructions: [
        'Increase tuner penetration to around 8–9 mm for a pronounced mismatch. The manual recommends the double-minimum method when the difference between maximum and minimum exceeds 10 dB.',
        'Find a power minimum on the full plot. Select Around probe for a closer view and use fine carriage steps to record the bottom. Pick a minimum well within the ruler range so you can reach both flanks later.',
        'Record the next minimum to either side with all other settings fixed. Twice the spacing between these adjacent minima gives the guide wavelength.',
      ],
      controls: ['tunerDepth_mm', 'carriage_mm', 'scanWindow', ...meterControls],
      readings: [position, meter, probePower],
      records: [{ key: 'high-min', label: 'Record reference minimum' }, { key: 'adjacent-min', label: 'Record adjacent minimum' }],
      requires: ['high-min', 'adjacent-min'],
      plot: scan,
    },
    {
      title: 'Measure the double-minimum width',
      instructions: [
        'Return to the first high-SWR minimum. Use twice its recorded power as your measurement target. This is an increase of about 3 dB on a fixed meter range and gain.',
        'Select Around probe and find the target on each side of that same minimum using fine carriage steps. Record the left and right positions with all other settings fixed.',
        'Divide the measured guide wavelength by π times the distance between those positions to estimate SWR. Use that estimate to calculate |Γ|. The exact lossless result shows the accuracy of the high-SWR approximation.',
      ],
      controls: ['carriage_mm', 'scanWindow', ...meterControls],
      readings: [position, meter, probePower, doubleTarget],
      records: [{ key: 'double-left', label: 'Record left double-power point' }, { key: 'double-right', label: 'Record right double-power point' }],
      requires: ['double-left', 'double-right'],
      plot: scan,
    },
    {
      title: 'Review and export the measurements',
      instructions: [
        'Compare the SWR and reflection magnitude as tuner penetration increases. Both increase when more power is reflected.',
        'Compare the exact lossless high-SWR result with the manual approximation. Save your observations and calculated results using Download CSV.',
      ],
      controls: [],
    },
  ],
  results: [
    { key: 'measuredFrequency_Hz', label: 'Measured source frequency', unit: 'GHz', scale: 1e-9, digits: 4 },
    { key: 'lowSwr', label: 'Low SWR', digits: 2 }, { key: 'lowReflection', label: 'Low |Γ|', digits: 3 },
    { key: 'mediumSwr', label: 'Medium SWR', digits: 2 }, { key: 'mediumReflection', label: 'Medium |Γ|', digits: 3 },
    { key: 'lambdaG_mm', label: 'Guide wavelength', unit: 'mm', digits: 2 },
    doubleTarget,
    { key: 'width_mm', label: 'Double-minimum width', unit: 'mm', digits: 2 },
    { key: 'doubleSwr', label: 'High SWR (manual approximation)', digits: 2 },
    { key: 'exactDoubleSwr', label: 'High SWR (exact lossless result)', digits: 2 },
    { key: 'doubleReflection', label: 'High |Γ|', digits: 3 },
  ],
};
