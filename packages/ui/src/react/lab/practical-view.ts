import type { PracticalId, PracticalReadings, PracticalSnapshot } from '@lab/engine';
import type { ScopeSignal } from '../../cro';
import type { PracticalPresentation, PracticalReadout } from '../../practical-panel';
import { klystronTuningPresentation } from '../../practicals/klystron-tuning';
import { swrReflectionPresentation } from '../../practicals/swr-reflection';
import { smithImpedancePresentation } from '../../practicals/smith-impedance';
import { waveguideMeasurementPresentation } from '../../practicals/waveguide-measurement';

export const practicalPresentations: Record<PracticalId, PracticalPresentation> = {
  'klystron-tuning': klystronTuningPresentation,
  'swr-reflection': swrReflectionPresentation,
  'smith-impedance': smithImpedancePresentation,
  'waveguide-measurement': waveguideMeasurementPresentation,
};

export function formatPracticalReading(readings: PracticalReadings, { key, scale = 1, digits = 2, unit }: PracticalReadout) {
  const value = readings[key];
  if (typeof value === 'number' && Number.isFinite(value)) return `${(value * scale).toFixed(digits)}${unit ? ` ${unit}` : ''}`;
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return undefined;
}

export function practicalLiveFields(id: PracticalId): readonly PracticalReadout[] {
  const klystron = id === 'klystron-tuning';
  return [
    { key: klystron ? 'detector_mV' : id === 'waveguide-measurement' ? 'acAmplitude_V' : 'detectorV_V',
      label: 'Detector', unit: 'mV', scale: klystron ? 1 : 1000 },
    { key: 'dip_dB', label: 'Frequency-meter dip', unit: 'dB' },
    { key: klystron ? 'beamCurrent_mA' : id === 'waveguide-measurement' ? 'beamCurrent_A' : 'current_A',
      label: 'Beam current', unit: 'mA', scale: klystron ? 1 : 1000 },
    { key: klystron ? 'sourcePower_mW' : 'sourcePower_W', label: 'Source power', unit: 'mW', scale: klystron ? 1 : 1000 },
  ];
}

export function practicalScopeSignal(id: PracticalId, view: PracticalSnapshot): ScopeSignal {
  const { readings, values } = view;
  const number = (key: string): number => {
    const value = readings[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  };
  if (id === 'klystron-tuning') {
    const dc_V = number('detector_mV') / 1000;
    const ac_V = number('envelope_mVpp') / 1000;
    const sweep = readings['scopeTrace_mV'];
    return { dc_V, ac_V, amOn: ac_V > 0, modulation_Hz: number('modulation_Hz'),
      ...(values['mode'] === 2 && Array.isArray(sweep) ? { trace_mV: sweep } : { low_V: dc_V - ac_V / 2 }) };
  }
  const ac_V = number('acAmplitude_V');
  return { ac_V, dc_V: number('dcLevel_V'), amOn: ac_V > 0 };
}
