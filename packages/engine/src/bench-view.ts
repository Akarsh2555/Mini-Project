import type { BenchOutputs } from '@lab/core';
import { type NoiseProfile } from './channel';
import { buildReport } from './report';
import { Session, type NewEvent } from './session';

export type BenchAction = Exclude<NewEvent, { type: 'recordFrequency' | 'recordMinimum' }> |
  { type: 'recordFrequency' | 'recordMinimum' | 'reset' } |
  { type: 'profile'; profile: NoiseProfile };

export function runBenchAction(session: Session, action: BenchAction): Session {
  const t = session.now + 0.25;
  switch (action.type) {
    case 'reset': return new Session(session.cfg, session.seed, session.profile);
    case 'profile': return Session.replay(session.cfg, session.seed, action.profile, session.log);
    case 'recordFrequency': {
      if (!session.allowed.recordFrequency) throw new RangeError('Start the source before recording frequency.');
      const drum_mm = session.num('wavemeterDrum_mm');
      session.do({ type: action.type, drum_mm, f_user_Hz: session.models.wavemeter.nominalFreq_Hz(drum_mm) }, t);
      break;
    }
    case 'recordMinimum': {
      if (!session.allowed.recordMinimum) throw new RangeError('Start the source before recording a minimum.');
      session.do({ type: action.type, x_mm: session.num('carriage_mm') }, t);
      break;
    }
    case 'submit': {
      if (!session.allowed.submit) throw new RangeError('Record a frequency and two distinct minima before submitting.');
      session.do(action, t);
      break;
    }
    default: session.do(action, t);
  }
  return session;
}

function standingWave(session: Session, outputs: BenchOutputs): { x: number; v: number }[] {
  if (!session.submissions.length || !session.readings.length) return [];
  const positions = session.readings.map((r) => r.x_mm);
  const left = Math.min(...positions) - 5;
  const span = Math.max(...positions) + 5 - left;
  const f = session.truth(session.now).f_Hz;
  const line = session.models.line;
  return Array.from({ length: 121 }, (_, i) => {
    const x = left + (i * span) / 120;
    const d = line.distanceFromLoad_m(x, outputs.xLoad_mm);
    return { x, v: d === null ? 0 : line.fieldMagnitude(d, f, session.termination) };
  });
}

export function benchView(session: Session, studentId: string) {
  const o = session.outputs(session.now);
  return {
    now: session.now,
    profile: session.profile,
    controls: Object.fromEntries(session.controls),
    topology: session.topology,
    components: session.components,
    links: session.links,
    outputs: o,
    meter_V: session.readMeter(session.now),
    drumFrequency_Hz: session.models.wavemeter.nominalFreq_Hz(session.num('wavemeterDrum_mm')),
    stage: session.stage,
    allowed: session.allowed,
    freq: session.freq,
    readings: session.readings,
    submission: session.submissions.at(-1) ?? null,
    modes: session.availableModes(),
    curve: standingWave(session, o),
    report: buildReport(session, studentId),
  };
}

export type BenchView = ReturnType<typeof benchView>;
