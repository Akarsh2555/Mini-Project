/**
 * The spec's six states, but the stage is a pure function of live physics and the immutable log;
 * nothing is latched (AGENT.md rule 8). Actions are gated by physics, not by stage: you may record
 * a minimum whenever the source is running, and you may submit once a valid frequency record and
 * two distinct minima exist.
 */
export type StageName =
  | 'UNASSEMBLED'
  | 'ASSEMBLED'
  | 'SOURCE_OSCILLATING'
  | 'WAVEMETER_TUNED'
  | 'MINIMA_LOCATED'
  | 'CALCULATED_AND_VERIFIED';

export interface StageInputs {
  /** topology valid AND every flange bolted (live) */
  assembled: boolean;
  /** klystron output above threshold (live) */
  oscillating: boolean;
  /** records taken while the dip was >= minDip_dB (from the log) */
  validFrequencyRecords: number;
  /** minima >= minSeparation_mm apart, recorded while live (from the log) */
  distinctMinima: number;
  /** a submission passed (from the log) */
  verifiedPass: boolean;
}

export function deriveStage(s: StageInputs, minFreq = 1, minMinima = 2): StageName {
  if (!s.assembled) return 'UNASSEMBLED';
  if (!s.oscillating) return 'ASSEMBLED';
  if (s.validFrequencyRecords < minFreq) return 'SOURCE_OSCILLATING';
  if (s.distinctMinima < minMinima) return 'WAVEMETER_TUNED';
  if (!s.verifiedPass) return 'MINIMA_LOCATED';
  return 'CALCULATED_AND_VERIFIED';
}

export function allowedActions(
  s: StageInputs,
): Record<'recordFrequency' | 'recordMinimum' | 'submit', boolean> {
  const live = s.assembled && s.oscillating;
  return {
    recordFrequency: live,
    recordMinimum: live,
    submit: s.validFrequencyRecords >= 1 && s.distinctMinima >= 2,
  };
}
