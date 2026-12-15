import {
  answerControl, benchView, checkRecord, PracticalSession, practicalModels, runBenchAction, Session,
  type BenchView, type Check, type Hint, type PlacedComponent, type PracticalAction, type PracticalCheck,
  type PracticalId, type PracticalSnapshot, type SessionEvent,
} from '@lab/engine';
import { canonicalJson, sha256Hex } from './canonical';
import { assertRunConfig, RunEngineError, type EngineVersion, type RunConfigSnapshot } from './experiment';
import { cutoffAnswersSchema, cutoffEventSchema, practicalAnswersSchema, practicalEventSchema, seedSchema, type ExperimentId, type Grade, type RunAction, type SubmitAnswers } from './schemas';

export interface RunEvent {
  seq: number;
  eventType: string;
  payload: Record<string, unknown>;
}

export type CutoffGradeCheck = Omit<Check, 'truth' | 'relErr'> & { truth: number | null; relErr: number | null };
type CutoffSubmission = NonNullable<BenchView['submission']>;
export type CutoffRunView = Omit<BenchView, 'report' | 'submission'> & {
  submission: (Omit<CutoffSubmission, 'result'> & {
    result: Omit<CutoffSubmission['result'], 'checks'> & { checks: readonly CutoffGradeCheck[] };
  }) | null;
};
export type RunView = CutoffRunView | PracticalSnapshot;
export type GradeCheck = CutoffGradeCheck | PracticalCheck;
export interface GradeResult {
  grade: Grade;
  checks: readonly GradeCheck[];
  hints: readonly Hint[];
}

export interface RunExecution {
  events: readonly RunEvent[];
  view: RunView;
}

export interface LogHashInput {
  experimentId: ExperimentId;
  seed: string;
  profile: RunConfigSnapshot['profile'];
  engineVersion: EngineVersion;
  events: readonly RunEvent[];
}

/** Preserve legacy uint32 seeds; mix both words of other signed-i64 seeds for the v1 engine. */
export function engineSeedV1(decimal: string): number {
  const bits = BigInt.asUintN(64, BigInt(seedSchema.parse(decimal)));
  return Number((bits ^ (bits >> 32n)) & 0xffffffffn);
}

export async function computeLogHash({ experimentId, seed, profile, engineVersion, events }: LogHashInput): Promise<string> {
  seedSchema.parse(seed);
  const input = {
    experimentId, seed, profile, engineVersion,
    events: events.map(({ seq, eventType, payload }) => ({ seq, eventType, payload })),
  };
  return sha256Hex(canonicalJson(input));
}

function encodeCutoff({ seq, type: eventType, t: logicalTime_s, ...fields }: SessionEvent): RunEvent {
  return { seq, eventType, payload: { ...fields, logicalTime_s } };
}

function decodeCutoff({ seq, eventType, payload }: RunEvent): SessionEvent {
  const { logicalTime_s, ...fields } = payload;
  return cutoffEventSchema.parse({ ...fields, t: logicalTime_s, seq, type: eventType });
}

function encodePractical({ type: eventType, ...payload }: PracticalAction, seq: number): RunEvent {
  return { seq, eventType, payload };
}

function decodePractical({ eventType, payload }: RunEvent): PracticalAction {
  return practicalEventSchema.parse({ ...payload, type: eventType });
}

function requireSequence(events: readonly RunEvent[]): void {
  events.forEach(({ seq }, index) => {
    if (seq !== index) throw new RunEngineError('Run events must be contiguous and ordered from sequence zero.');
  });
}

export function importCutoffEvents(log: unknown): RunEvent[] {
  const events = cutoffEventSchema.array().parse(log).map(encodeCutoff);
  requireSequence(events);
  return events;
}

function modelFor(id: PracticalId) {
  const model = practicalModels.get(id);
  if (!model) throw new RunEngineError('This experiment has no model in the selected engine version.');
  return model;
}

export function importPracticalEvents(experimentId: ExperimentId, seed: string, log: unknown): RunEvent[] {
  if (experimentId === 'cutoff-frequency') throw new RunEngineError('Use the cutoff event importer for this experiment.');
  // Engine replay handles legacy runs that predate bench assembly controls.
  return new PracticalSession(modelFor(experimentId), engineSeedV1(seed), practicalEventSchema.array().parse(log)).log.map(encodePractical);
}

export type ReplayedRun =
  | { kind: 'cutoff'; session: Session }
  | { kind: 'practical'; session: PracticalSession };

export function replayState(config: RunConfigSnapshot, seed: string, events: readonly RunEvent[]): ReplayedRun {
  assertRunConfig(config);
  requireSequence(events);
  const seed32 = engineSeedV1(seed);
  if (config.experimentId === 'cutoff-frequency') {
    return { kind: 'cutoff', session: Session.replay(config.config, seed32, config.profile, events.map(decodeCutoff)) };
  }
  const session = new PracticalSession(modelFor(config.experimentId), seed32, events.map(decodePractical));
  if (session.log.length !== events.length) {
    throw new RunEngineError('Normalize older practical events before replaying this run.');
  }
  return { kind: 'practical', session };
}

function jsonSnapshot<T>(value: T): T {
  // Cache JSON and replay use the same representations for NaN and absent values.
  return JSON.parse(JSON.stringify(value)) as T;
}

function viewOf(run: ReplayedRun, revision: number, studentId: string): RunView {
  if (run.kind === 'practical') return jsonSnapshot(run.session.snapshot(revision));
  const { report: _legacyReport, submission, ...view } = benchView(run.session, studentId);
  return jsonSnapshot({
    ...view,
    submission: submission ? {
      ...submission,
      result: {
        ...submission.result,
        checks: submission.result.checks.map((check) => ({
          ...check,
          truth: Number.isFinite(check.truth) ? check.truth : null,
          relErr: Number.isFinite(check.relErr) ? check.relErr : null,
        })),
      },
    } : null,
  });
}

export function replayRun(
  config: RunConfigSnapshot, seed: string, events: readonly RunEvent[], revision: number, studentId = 'student',
): RunView {
  return viewOf(replayState(config, seed, events), revision, studentId);
}

function componentById(session: Session, id: string): PlacedComponent {
  const component = session.cfg.components.find((part) => part.id === id);
  if (!component) throw new RunEngineError('Unknown component.');
  return { id: component.id, kind: component.kind };
}

function lastCutoffEvent(session: Session): RunEvent {
  const event = session.log.at(-1);
  if (!event) throw new RunEngineError('The cutoff engine did not record an event.');
  return encodeCutoff(event);
}

function applyCutoff(session: Session, action: RunAction): RunEvent {
  switch (action.type) {
    case 'place': {
      const components = action.components.map(({ id }) => componentById(session, id));
      if (new Set(components.map(({ id }) => id)).size !== components.length) {
        throw new RunEngineError('A component appears more than once.');
      }
      runBenchAction(session, { type: 'place', components });
      break;
    }
    case 'link': {
      const links = action.links.map(({ from, to, bolted }) => ({
        from: componentById(session, from).id, to: componentById(session, to).id, bolted,
      }));
      if (links.length > session.cfg.components.length ** 2 || links.some(({ from, to }) => from === to)) {
        throw new RunEngineError('Invalid flange connection.');
      }
      runBenchAction(session, { type: 'link', links });
      break;
    }
    case 'control': {
      const spec = session.cfg.controls.find(({ id }) => id === action.id);
      if (!spec) throw new RunEngineError('Unknown instrument control.');
      const { value } = action;
      if (spec.kind === 'switch') {
        if (typeof value !== 'boolean') throw new RunEngineError('Expected an on/off value.');
      } else {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < (spec.min ?? 0) || value > (spec.max ?? 1)) {
          throw new RunEngineError('A numeric input is outside its allowed range.');
        }
        if (spec.kind === 'mode' && value !== spec.default && !session.availableModes().some(({ mode }) => mode === value)) {
          throw new RunEngineError('Select a reachable klystron mode.');
        }
      }
      runBenchAction(session, action);
      break;
    }
    case 'recordFrequency':
    case 'recordMinimum':
      runBenchAction(session, action);
      break;
    default:
      throw new RunEngineError('This observation belongs to another experiment.');
  }
  return lastCutoffEvent(session);
}

function applyPractical(session: PracticalSession, action: RunAction): RunEvent {
  if (action.type === 'control' && typeof action.value === 'number') {
    const control: PracticalAction = { ...action, value: action.value };
    session.apply(control);
    return encodePractical(control, session.log.length - 1);
  }
  if (action.type === 'record' && action.key !== checkRecord) {
    session.apply(action);
    return encodePractical(action, session.log.length - 1);
  }
  throw new RunEngineError('This action cannot be used on the practical bench.');
}

function engineResult<T>(execute: () => T): T {
  try {
    return execute();
  } catch (error) {
    if (error instanceof RangeError) throw new RunEngineError(error.message, { cause: error });
    throw error;
  }
}

export function applyRunActions(
  config: RunConfigSnapshot, seed: string, committedEvents: readonly RunEvent[],
  actions: readonly RunAction[], revision: number, studentId = 'student',
): RunExecution {
  // A fresh engine contains all tentative state until the whole batch succeeds.
  const run = replayState(config, seed, committedEvents);
  return engineResult(() => {
    const events = actions.map((action) => run.kind === 'cutoff'
      ? applyCutoff(run.session, action) : applyPractical(run.session, action));
    return { events, view: viewOf(run, revision, studentId) };
  });
}

export function getRunGrade(config: RunConfigSnapshot, view: RunView): GradeResult | null {
  if (config.experimentId === 'cutoff-frequency' && 'submission' in view) {
    const result = view.submission?.result;
    return result ? { grade: result.grade, checks: result.checks, hints: result.hints } : null;
  }
  if ('checks' in view && view.checks?.length) {
    return { grade: view.checks.every(({ passed }) => passed) ? 'pass' : 'fail', checks: view.checks, hints: [] };
  }
  return null;
}

export function submitRun(
  config: RunConfigSnapshot, seed: string, committedEvents: readonly RunEvent[],
  answers: SubmitAnswers | undefined, revision: number, studentId = 'student',
): RunExecution & GradeResult {
  const run = replayState(config, seed, committedEvents);
  return engineResult(() => {
    const events: RunEvent[] = [];
    if (run.kind === 'cutoff') {
      const parsed = cutoffAnswersSchema.safeParse(answers);
      if (!parsed.success) throw new RunEngineError('Enter the frequency, guide wavelength and cutoff frequency first.');
      runBenchAction(run.session, { type: 'submit', ...parsed.data });
      events.push(lastCutoffEvent(run.session));
    } else {
      if (config.experimentId === 'cutoff-frequency') throw new RunEngineError('The run and bench do not match.');
      const keys = new Set(run.session.snapshot(revision).records.map(({ key }) => key));
      if (modelFor(config.experimentId).recordKeys.some((key) => !keys.has(key))) {
        throw new RunEngineError('Finish all required observations before submitting.');
      }
      if (answers) {
        const parsed = practicalAnswersSchema.safeParse(answers);
        if (!parsed.success) throw new RunEngineError('Enter numeric calculation answers.');
        const expected = config.config.bench.answers;
        if (Object.keys(parsed.data).length !== expected.length) throw new RunEngineError('Enter all required calculation answers.');
        // Use the configured ordering for a stable event log, regardless of JSON object key order.
        for (const { key } of expected) {
          const value = parsed.data[key];
          if (value === undefined) throw new RunEngineError('A required calculation answer is missing.');
          events.push(applyPractical(run.session, { type: 'control', id: answerControl(key), value }));
        }
      }
      const verify: PracticalAction = { type: 'record', key: checkRecord };
      run.session.apply(verify);
      events.push(encodePractical(verify, run.session.log.length - 1));
    }
    const view = viewOf(run, revision, studentId);
    const grade = getRunGrade(config, view);
    if (!grade) throw new RunEngineError('The experiment has no verification result.');
    return { events, view, ...grade };
  });
}

export interface ReplayFrame {
  seq: number;
  eventType: string;
  event?: RunEvent;
  view: RunView;
}

export function replayFrames(
  config: RunConfigSnapshot, seed: string, events: readonly RunEvent[],
  { offset, limit }: { offset: number; limit: number }, studentId = 'student',
): ReplayFrame[] {
  const run = replayState(config, seed, []);
  requireSequence(events);
  const frames: ReplayFrame[] = [];
  events.slice(0, offset + limit).forEach((event, index) => {
    if (run.kind === 'cutoff') run.session.apply(decodeCutoff(event));
    else run.session.apply(decodePractical(event), true);
    if (index >= offset) frames.push({ seq: event.seq, eventType: event.eventType, event, view: viewOf(run, 0, studentId) });
  });
  return frames;
}
