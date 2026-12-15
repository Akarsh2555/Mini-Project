import { type PracticalId, type PracticalModel } from '../practical';
import { klystronTuningModel } from './klystron-tuning';
import { waveguideMeasurementModel } from './waveguide-measurement';
import { swrReflectionModel } from './swr-reflection';

export const practicalModels: ReadonlyMap<string, PracticalModel> = new Map<PracticalId, PracticalModel>([
  ['klystron-tuning', klystronTuningModel],
  ['waveguide-measurement', waveguideMeasurementModel],
  ['swr-reflection', swrReflectionModel],
]);
