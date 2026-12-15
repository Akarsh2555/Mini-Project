import type { PracticalPresentation } from '../practical-panel';

const sourceControls = ['power', 'mode', 'beam', 'repeller', 'cavityPlunger'];
const detectorControls = ['attenuation', 'plunger', 'meterRange'];
const frequencyControls = [...sourceControls, 'drum', ...detectorControls];
const sourcePower = { key: 'sourcePower_mW', label: 'RF output', unit: 'mW', digits: 2 };
const detector = { key: 'detector_mV', label: 'Detector voltage', unit: 'mV', digits: 2 };
const detectorCurrent = { key: 'detectorCurrent_uA', label: 'Microammeter', unit: 'µA DC', digits: 2 };
const meterStatus = { key: 'meterStatus', label: 'Microammeter range status' };
const beamCurrent = { key: 'beamCurrent_mA', label: 'Beam current', unit: 'mA', digits: 2 };
const chartFrequency = { key: 'chart_GHz', label: 'Frequency-meter chart', unit: 'GHz', digits: 5 };
const dip = { key: 'dip_dB', label: 'Absorption dip', unit: 'dB', digits: 2 };
const sweep = { x: 'sweep_V', y: 'sweep_mW', xLabel: 'Repeller voltage (V)', yLabel: 'RF output (mW)' };
const drum = { x: 'drumSweep_mm', y: 'drumSweep_mV', xLabel: 'Frequency-meter drum (mm)', yLabel: 'Detector voltage (mV)' };

export const klystronTuningPresentation: PracticalPresentation = {
  id: 'klystron-tuning',
  title: 'Reflex klystron characteristics and electronic tuning',
  description: 'Find a klystron mode, measure how far its frequency can be tuned electronically, and observe AM and FM on the scope.',
  manualPages: '13–16',
  stages: [
    {
      title: 'Find the CW power peak',
      instructions: [
        'Connect the klystron through the isolator, frequency meter and attenuator to the detector. Set attenuation to zero and select CW. Switch on the beam supply and set the beam to 300 V.',
        'Leave the frequency-meter drum at zero. Sweep the negative repeller voltage to find an RF power peak near −205 V. The repeller controls when electron bunches return to the cavity and transfer energy.',
        'Adjust both plungers for maximum DC detector current. The klystron mount plunger tunes the resonant cavity. The detector plunger tunes the detector coupling. Raise the microammeter range if it shows Over range.',
        'Record the peak. Keep the same mode, beam voltage and mount plunger position for the frequency measurements.',
      ],
      controls: [...sourceControls, ...detectorControls],
      readings: [sourcePower, detector, detectorCurrent, meterStatus, beamCurrent],
      records: [{ key: 'cw-peak', label: 'Record CW peak' }],
      requires: ['cw-peak'],
      plot: sweep,
    },
    {
      title: 'Measure the center frequency',
      instructions: [
        'Keep the repeller at the recorded peak. Turn the frequency-meter drum toward the narrow detector dip. At resonance the meter cavity absorbs some of the incident microwave power.',
        'Use fine drum steps around the dip. Record the chart frequency at maximum dip depth.',
      ],
      controls: frequencyControls,
      readings: [sourcePower, detector, detectorCurrent, meterStatus, chartFrequency, dip],
      records: [{ key: 'cw-frequency', label: 'Record center frequency' }],
      requires: ['cw-frequency'],
      plot: drum,
    },
    {
      title: 'Measure the tuning range',
      instructions: [
        'This lab defines electronic tuning range between the two half-power points of the same mode. Use half of the recorded peak RF power as your target.',
        'Set the drum to zero, then make the repeller more negative until RF power is close to half the peak. Retune the frequency meter to its dip and record that frequency.',
        'Repeat on the less negative side of the peak. The range is the absolute difference between the two frequency readings.',
      ],
      controls: frequencyControls,
      readings: [sourcePower, detectorCurrent, meterStatus, chartFrequency, dip],
      records: [
        { key: 'more-negative-edge', label: 'Record more negative side' },
        { key: 'less-negative-edge', label: 'Record less negative side' },
      ],
      requires: ['more-negative-edge', 'less-negative-edge'],
      plot: drum,
    },
    {
      title: 'Observe square-wave AM',
      instructions: [
        'Detune the frequency meter and return the repeller close to the peak. Select AM. The beam voltage now alternates between two levels.',
        'Change the AM amplitude and rate. Watch the height and spacing of the steps on the detector-voltage trace, then record your settings.',
      ],
      controls: [...frequencyControls, 'amAmplitude', 'amFrequency'],
      readings: [
        { key: 'envelope_mVpp', label: 'Detector swing', unit: 'mVpp', digits: 2 },
        { key: 'modulation_Hz', label: 'Modulation rate', unit: 'Hz', digits: 0 },
      ],
      records: [{ key: 'am-trace', label: 'Record AM observation' }],
      requires: ['am-trace'],
      plot: { x: 'time_ms', y: 'voltage_mV', xLabel: 'Time (ms)', yLabel: 'Detector voltage (mV)' },
    },
    {
      title: 'Sweep a mode on the scope',
      instructions: [
        'Select FM and increase the repeller sweep width. The X–Y plot shows repeller voltage horizontally and detector voltage vertically. The detector output follows the RF power after the bench losses.',
        'Shift the repeller bias and vary the sweep width to explore the mode shape. The sweep-rate knob changes the duration of each pass on the CRO. Adjust attenuation or the detector plunger to see how they affect the loaded sweep, then record a sweep with a visible signal.',
      ],
      controls: [...frequencyControls, 'fmAmplitude', 'fmFrequency'],
      readings: [
        { key: 'sweepPeak_mW', label: 'Peak in this sweep', unit: 'mW', digits: 2 },
        { key: 'sweepPeriod_ms', label: 'Sweep duration', unit: 'ms', digits: 2 },
        { key: 'envelope_mVpp', label: 'Detector swing', unit: 'mVpp', digits: 2 },
      ],
      records: [{ key: 'fm-sweep', label: 'Record FM observation' }],
      requires: ['fm-sweep'],
      plot: { x: 'sweep_V', y: 'sweepDetector_mV', xLabel: 'Repeller voltage (V)', yLabel: 'Detector voltage (mV)' },
    },
  ],
  results: [
    { key: 'peakPower_mW', label: 'Recorded peak output', unit: 'mW', digits: 2 },
    { key: 'peakDetector_uA', label: 'Recorded peak detector current', unit: 'µA DC', digits: 2 },
    { key: 'halfPower_mW', label: 'Half-power target', unit: 'mW', digits: 2 },
    { key: 'center_GHz', label: 'Center frequency', unit: 'GHz', digits: 5 },
    { key: 'first_GHz', label: 'More negative side', unit: 'GHz', digits: 5 },
    { key: 'second_GHz', label: 'Less negative side', unit: 'GHz', digits: 5 },
    { key: 'tuningRange_MHz', label: 'Electronic tuning range', unit: 'MHz', digits: 2 },
    { key: 'sensitivity_MHz_per_V', label: 'Mean electronic tuning sensitivity', unit: 'MHz/V', digits: 3 },
  ],
};
