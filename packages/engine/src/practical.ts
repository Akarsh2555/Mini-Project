import { answerControl, benchState, checkRecord, practicalBench, setupChanged, type PracticalBenchState, type PracticalCheck } from './practical-bench';

export type PracticalId = 'klystron-tuning' | 'waveguide-measurement' | 'swr-reflection' | 'smith-impedance';
export type PracticalValues = Readonly<Record<string, number>>;
export type PracticalReadings = Readonly<Record<string, number | readonly number[] | boolean | string | null>>;

export interface PracticalControl {
  id: string;
  component: string;
  label: string;
  unit?: string;
  min: number;
  max: number;
  step: number;
  pageStep?: number;
  turns?: number;
  initial: number;
  options?: readonly { value: number; label: string }[];
}

export interface PracticalRecord {
  key: string;
  values: PracticalValues;
  readings: PracticalReadings;
}

export interface PracticalSnapshot {
  revision: number;
  values: PracticalValues;
  readings: PracticalReadings;
  records: readonly PracticalRecord[];
  results: PracticalReadings;
  bench?: PracticalBenchState;
  checks?: readonly PracticalCheck[];
}

export interface PracticalModel {
  id: PracticalId;
  controls: readonly PracticalControl[];
  recordKeys: readonly string[];
  read(values: PracticalValues, seed: number, linkOk?: boolean): PracticalReadings;
  validateRecord?(key: string, snapshot: PracticalSnapshot): string | undefined;
  summarize?(records: readonly PracticalRecord[]): PracticalReadings;
}

export type PracticalAction = { type: 'control'; id: string; value: number } |
  { type: 'record'; key: string } | { type: 'reset' };

/** A run has a seed and a log. Readings and observations can be regenerated on either runtime. */
export class PracticalSession {
  private readonly defaults: PracticalValues;
  private values: PracticalValues;
  private readonly captures = new Map<string, PracticalRecord>();
  private readonly actions: PracticalAction[] = [];
  private checks: readonly PracticalCheck[] = [];

  constructor(private readonly model: PracticalModel, private readonly seed: number, log: readonly PracticalAction[] = []) {
    this.defaults = Object.fromEntries(model.controls.map(({ id, initial }) => [id, initial]));
    this.values = this.defaults;
    const hasSetup = log.some((action) => action.type === 'control' && action.id.startsWith('bench:'));
    const legacy = !hasSetup && log.some((action) => action.type === 'record');
    if (legacy) {
      this.apply({ type: 'control', id: 'bench:assemble', value: 1 });
      // Older TE10 runs used a continuously enabled AM source.
      if (model.id === 'waveguide-measurement') {
        for (const id of ['supplyOn', 'amOn']) {
          if (!log.some((action) => action.type === 'control' && action.id === id)) this.apply({ type: 'control', id, value: 1 });
        }
      }
    }
    // Accepted observations may predate the current instrument validation rules.
    for (const action of log) this.apply(action, true);
  }

  get log(): readonly PracticalAction[] { return this.actions; }

  apply(action: PracticalAction, restoringOldCaptures = false): void {
    switch (action.type) {
      case 'control': {
        if (action.id.startsWith('bench:')) {
          this.values = setupChanged(this.model.id, this.values, action.id, action.value);
          break;
        }
        if (action.id.startsWith('answer:') && practicalBench(this.model.id).answers.some((item) => answerControl(item.key) === action.id)) {
          if (!Number.isFinite(action.value)) throw new RangeError('Enter a finite numeric answer.');
          this.values = { ...this.values, [action.id]: action.value };
          this.checks = [];
          break;
        }
        const control = this.model.controls.find(({ id }) => id === action.id);
        const value = action.value;
        if (!control || !Number.isFinite(value) || value < control.min || value > control.max ||
          (control.options && !control.options.some((option) => option.value === value))) {
          throw new RangeError('Enter a value within the control’s range.');
        }
        this.values = { ...this.values, [action.id]: value };
        break;
      }
      case 'record': {
        const snapshot = this.snapshot(0);
        if (!snapshot.bench?.ready) throw new RangeError('Connect and bolt the bench before recording.');
        if (action.key === checkRecord) {
          this.checks = practicalBench(this.model.id).answers.map(({ key, absolute, relative }) => {
            const expected = snapshot.results[key];
            const submitted = snapshot.values[answerControl(key)];
            if (typeof expected !== 'number' || !Number.isFinite(expected)) throw new RangeError('Finish the required measurements first.');
            if (submitted === undefined) throw new RangeError('Enter all calculation answers first.');
            return { key, expected, submitted, passed: Math.abs(submitted - expected) <= Math.max(absolute, Math.abs(expected) * relative) };
          });
          break;
        }
        if (!this.model.recordKeys.includes(action.key)) throw new RangeError('Unknown observation.');
        const problem = restoringOldCaptures ? undefined : this.model.validateRecord?.(action.key, snapshot);
        if (problem) throw new RangeError(problem);
        // Curves belong to the live display. Saved observations contain the scalar readings.
        const readings = Object.fromEntries(Object.entries(snapshot.readings).filter(([, value]) => !Array.isArray(value)));
        this.captures.set(action.key, { key: action.key, values: this.values, readings });
        this.checks = [];
        break;
      }
      case 'reset':
        this.values = this.defaults;
        this.captures.clear();
        this.checks = [];
        this.actions.length = 0;
        return;
    }
    this.actions.push(action);
  }

  snapshot(revision: number): PracticalSnapshot {
    const records = [...this.captures.values()];
    const bench = benchState(this.model.id, this.values);
    const instrumentValues = bench.installed.includes('klystron') ? this.values : { ...this.values, ...practicalBench(this.model.id).powerOff };
    return {
      revision, values: this.values, readings: this.model.read(instrumentValues, this.seed, bench.ready), records,
      results: this.model.summarize?.(records) ?? {}, bench, checks: this.checks,
    };
  }
}

