import { parseConfig, practicalBench, practicalModels, type ControlConfig, type ExperimentConfig, type NoiseProfile, type PracticalControl, type PracticalId } from '@lab/engine';
import cutoff from '../../../experiments/cutoff-frequency/config.json' with { type: 'json' };
import klystron from '../../../experiments/klystron-tuning/config.json' with { type: 'json' };
import smith from '../../../experiments/smith-impedance/config.json' with { type: 'json' };
import swr from '../../../experiments/swr-reflection/config.json' with { type: 'json' };
import waveguide from '../../../experiments/waveguide-measurement/config.json' with { type: 'json' };
import { canonicalJson } from './canonical';
import type { ExperimentId } from './schemas';

export const ENGINE_VERSION = 'v1';
export type EngineVersion = typeof ENGINE_VERSION;

interface BaseRunConfigSnapshot {
  engineVersion: EngineVersion;
  profile: NoiseProfile;
}

export interface CutoffConfigSnapshot extends BaseRunConfigSnapshot {
  experimentId: 'cutoff-frequency';
  config: ExperimentConfig;
}

export interface PracticalConfigSnapshot extends BaseRunConfigSnapshot {
  experimentId: PracticalId;
  config: {
    shared: ExperimentConfig;
    experiment: typeof klystron | typeof swr | typeof waveguide | (typeof smith & { sharedSwrCalibration: typeof swr });
    bench: ReturnType<typeof practicalBench>;
  };
}

export type RunConfigSnapshot = CutoffConfigSnapshot | PracticalConfigSnapshot;

export class RunEngineError extends Error {
  override readonly name = 'RunEngineError';
}

export interface ExperimentSummary {
  id: ExperimentId;
  title: string;
  description: string;
  manualPages?: string;
  profiles: readonly NoiseProfile[];
  controls: readonly (ControlConfig | PracticalControl)[];
}

export interface ExperimentDetails extends ExperimentSummary {
  config: RunConfigSnapshot;
  theory: string;
  procedure: readonly string[];
  observations: readonly string[];
}

const base = parseConfig(cutoff);
const parameters = {
  'klystron-tuning': klystron,
  'waveguide-measurement': waveguide,
  'swr-reflection': swr,
  'smith-impedance': { ...smith, sharedSwrCalibration: swr },
};

export function createRunConfig(experimentId: ExperimentId, profile: NoiseProfile = 'realistic'): RunConfigSnapshot {
  if (experimentId === 'cutoff-frequency') {
    return { experimentId, engineVersion: ENGINE_VERSION, profile, config: structuredClone(base) };
  }
  if (profile !== 'realistic') throw new RunEngineError('This experiment supports only its reference measurement settings.');
  return {
    experimentId,
    engineVersion: ENGINE_VERSION,
    profile,
    config: structuredClone({ shared: base, experiment: parameters[experimentId], bench: practicalBench(experimentId) }),
  };
}

/** The current practical engine imports its calibration. Check the recorded release rather than silently using newer values. */
export function assertRunConfig(config: RunConfigSnapshot): void {
  if (config.engineVersion !== ENGINE_VERSION) throw new RunEngineError('This run needs an unavailable engine version.');
  if (config.experimentId === 'cutoff-frequency') {
    if (config.config.id !== config.experimentId) throw new RunEngineError('The saved configuration does not match the experiment.');
    return;
  }
  const expected = createRunConfig(config.experimentId, config.profile);
  if (canonicalJson(config.config) !== canonicalJson(expected.config)) {
    throw new RunEngineError('The saved calibration does not match this version of the practical engine.');
  }
}

export function importCutoffSnapshot(config: unknown, profile: NoiseProfile): CutoffConfigSnapshot {
  const value = structuredClone(config);
  if (typeof value === 'object' && value !== null && 'models' in value) {
    const models = value.models;
    if (typeof models === 'object' && models !== null && 'klystron' in models) {
      const source = models.klystron;
      if (typeof source === 'object' && source !== null && !Reflect.get(source, 'beamGun')) {
        // Match the legacy hosted server's migration of pre-gun-geometry files.
        Reflect.deleteProperty(source, 'supplyCurrentAtAnchor_A');
        Object.assign(source, { beamGun: base.models.klystron.beamGun, provenance: base.models.klystron.provenance });
      }
    }
  }
  const snapshot: CutoffConfigSnapshot = {
    experimentId: 'cutoff-frequency', engineVersion: ENGINE_VERSION, profile, config: parseConfig(value),
  };
  assertRunConfig(snapshot);
  return snapshot;
}

type ExperimentContent = Omit<ExperimentDetails, 'id' | 'config' | 'controls' | 'profiles'>;
const content: Record<ExperimentId, ExperimentContent> = {
  'cutoff-frequency': {
    title: 'WR-90 cutoff frequency',
    description: 'Use a slotted-line bench to measure guide wavelength and estimate the cutoff frequency.',
    theory: 'In the dominant TE₁₀ mode, the cutoff wavelength is twice the broad internal dimension. Interference between incident and reflected waves makes adjacent minima half a guide wavelength apart. The fitted guide wavelength and measured frequency determine the cutoff using the rectangular waveguide dispersion relation.',
    procedure: [
      'Assemble the klystron, isolator, wavemeter, attenuator, slotted line and short. Connect the flanges and bolt each joint.',
      'Power the source and tune the repeller for a clear detector signal. Adjust attenuation and probe depth to bring the meter on scale.',
      'Tune the wavemeter to its absorption dip, record the frequency and detune the cavity.',
      'Locate adjacent minima using matched readings on opposite sides of each null. Record their positions and calculate the guide wavelength and cutoff frequency.',
      'Submit the measured results and compare them with the geometry and uncertainty budget.',
    ],
    observations: ['The wavemeter absorbs at resonance.', 'Two adjacent minima are separated by half the guide wavelength.', 'The reported uncertainty depends on the measured wavelength and frequency.'],
  },
  'klystron-tuning': {
    title: 'Reflex klystron characteristics and electronic tuning',
    description: 'Find a klystron mode, measure how far its frequency can be tuned electronically, and observe AM and FM on the scope.',
    manualPages: '13–16',
    theory: 'The repeller returns an electron bunch through the cavity. Its return time determines whether the bunch transfers energy to the resonant field. Changing the repeller voltage within a mode changes both the microwave power and frequency. The detector and CRO show the envelope produced by amplitude or frequency modulation.',
    procedure: [
      'Connect and bolt the source, isolator, wavemeter, attenuator, crystal detector and microammeter.',
      'Select CW and tune the beam voltage, repeller and cavity plunger for the peak of an oscillation mode. Bring the detector meter on scale and record the peak.',
      'Find the wavemeter dip and record the centre frequency. Find the half-power points on both sides of the peak and measure their frequencies at the same beam setting.',
      'Use the two edge frequencies and their repeller-voltage difference to calculate the tuning range and sensitivity.',
      'Detune the wavemeter, select AM, and record the detector envelope. Select FM and record a repeller sweep through the mode.',
    ],
    observations: ['The CW detector reading peaks within an oscillation mode.', 'Square-wave AM varies the detector voltage with time.', 'The FM sweep traces the detector response across repeller voltages.'],
  },
  'waveguide-measurement': {
    title: 'TE₁₀ frequency and wavelength',
    description: 'Locate two adjacent minima and compare the frequencies measured by the wavemeter and through waveguide dispersion.',
    manualPages: '17–19',
    theory: 'The movable short produces a standing wave. Adjacent minima are separated by half the guide wavelength. In the TE₁₀ mode, the guide wavelength, free-space wavelength and broad internal dimension are related by the rectangular waveguide dispersion relation.',
    procedure: [
      'Assemble the slotted-line bench with the movable short and the probe detector meter. Enable AM and tune the source.',
      'Move the probe away from a null. Tune the wavemeter to its deepest absorption dip and record the chart frequency.',
      'Detune the wavemeter and locate adjacent minima. Increase the meter sensitivity if needed and record both carriage positions with the source and short settings fixed.',
      'Use the spacing and the broad internal dimension to calculate the guide wavelength, free-space wavelength and frequency. Compare the calculated frequency with the wavemeter reading.',
    ],
    observations: ['The detector signal falls when the wavemeter is tuned.', 'The movable short produces regularly spaced minima.', 'The two frequency estimates should agree within measurement tolerance.'],
  },
  'swr-reflection': {
    title: 'Standing-wave ratio and reflection coefficient',
    description: 'Adjust the S-S tuner and measure SWR by the direct and double-minimum methods.',
    manualPages: '20–23',
    theory: 'A mismatch reflects part of the incident wave. The standing-wave ratio compares maximum and minimum voltage, so a calibrated power ratio is converted using its square root. Sharp minima at high SWR support the double-minimum estimate from the width between equal-power points just above a null.',
    procedure: [
      'Connect the tunable slotted line and matched load. Enable AM, bring the meter on scale, and confirm that a retracted tuner gives a nearly flat trace.',
      'Measure the frequency at the wavemeter dip and detune the meter before scanning.',
      'At low and medium tuner penetration, record adjacent maxima and minima at fixed settings. Use their power ratios to calculate the SWR and reflection magnitude.',
      'Increase the mismatch, record two adjacent minima, and find both positions where the power equals twice the recorded reference minimum.',
      'Calculate the high-SWR estimate from the guide wavelength and double-minimum width. Compare with the exact lossless model.',
    ],
    observations: ['Greater mismatch raises the separation between maxima and minima.', 'A strong mismatch produces narrow nulls.', 'The double-minimum estimate is most accurate at high SWR.'],
  },
  'smith-impedance': {
    title: 'Unknown impedance with a Smith chart',
    description: 'Measure the standing-wave ratio and the shift in a minimum when you substitute a reference short. Use both observations to find complex load impedance.',
    manualPages: '24–26',
    theory: 'The standing-wave ratio S gives the magnitude of the reflection coefficient as (S − 1)/(S + 1). Measure two adjacent minima with the reference short to find the guide wavelength. The signed displacement from a load minimum to the first short minimum gives the phase relative to the short. Plot the coefficient Γ on the impedance Smith chart, where the normalized impedance is z = (1 + Γ)/(1 − Γ).',
    procedure: [
      'Assemble the slotted-line bench and tune the klystron in AM. Find the wavemeter dip, record the frequency, then detune the wavemeter.',
      'Select the tuner and matched load. Set the tuner penetration and record the power maximum and adjacent minimum without changing the setup.',
      'Select the reference short at the same load plane. Record two adjacent minima to measure half the guide wavelength.',
      'Use the load power ratio and signed minimum shift to solve for normalized resistance and reactance, then submit the calculation.',
    ],
    observations: ['SWR determines the radius of a constant-reflection circle.', 'The reference short establishes a phase reference.', 'Minima repeat every half guide wavelength, so either adjacent short minimum gives the same reflection phase.'],
  },
};

function experimentSummary(id: ExperimentId): ExperimentSummary {
  const { title, description, manualPages } = content[id];
  return {
    id, title, description,
    ...(manualPages ? { manualPages } : {}),
    profiles: id === 'cutoff-frequency' ? ['ideal', 'realistic'] : ['realistic'],
    controls: structuredClone(id === 'cutoff-frequency' ? base.controls : practicalModels.get(id)?.controls ?? []),
  };
}

export function listExperiments(): readonly ExperimentSummary[] {
  const ids = ['klystron-tuning', 'waveguide-measurement', 'swr-reflection', 'smith-impedance', 'cutoff-frequency'] satisfies ExperimentId[];
  return ids.map(experimentSummary);
}

export function getExperiment(id: ExperimentId): ExperimentDetails {
  return { ...experimentSummary(id), ...content[id], config: createRunConfig(id) };
}
