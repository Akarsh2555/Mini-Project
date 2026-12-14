import { type BenchAction, type ExperimentConfig, type Session } from '@lab/engine';

export class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export const object = (value: unknown): Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new RequestError(400, 'Expected a JSON object.');
  return value as Record<string, unknown>;
};

const invalid = (message: string): never => { throw new RequestError(422, message); };

function numberIn(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return invalid('A numeric input is outside its allowed range.');
  return value;
}

function componentId(value: unknown, cfg: ExperimentConfig): string {
  const component = cfg.components.find((item) => item.id === value);
  return component?.id ?? invalid('Unknown component.');
}

export function validateAction(raw: unknown, session: Session): BenchAction {
  const a = object(raw);
  const cfg = session.cfg;
  switch (a['type']) {
    case 'control': {
      const c = cfg.controls.find((control) => control.id === a['id']);
      if (!c) return invalid('Unknown instrument control.');
      const input = a['value'];
      if (c.kind === 'switch') {
        if (typeof input !== 'boolean') return invalid('Expected an on/off value.');
        return { type: 'control', id: c.id, value: input };
      }
      const value = numberIn(input, c.min ?? 0, c.max ?? 1);
      if (c.kind === 'mode' && value !== c.default && !session.availableModes().some((m) => m.mode === value)) return invalid('Select a reachable klystron mode.');
      return { type: 'control', id: c.id, value };
    }
    case 'place': {
      const items = a['components'];
      if (!Array.isArray(items) || items.length > cfg.components.length) return invalid('Invalid list of components.');
      const ids = items.map((item: unknown) => componentId(object(item)['id'], cfg));
      if (new Set(ids).size !== ids.length) return invalid('A component appears more than once.');
      return { type: 'place', components: ids.map((id) => cfg.components.find((c) => c.id === id) ?? invalid('Unknown component.')) };
    }
    case 'link': {
      const items = a['links'];
      if (!Array.isArray(items) || items.length > cfg.components.length ** 2) return invalid('Invalid list of connections.');
      const links = items.map((item: unknown) => {
        const link = object(item);
        const from = componentId(link['from'], cfg);
        const to = componentId(link['to'], cfg);
        const bolted = link['bolted'];
        if (from === to || typeof bolted !== 'boolean') return invalid('Invalid flange connection.');
        return { from, to, bolted };
      });
      return { type: 'link', links };
    }
    case 'profile': {
      const profile = a['profile'];
      if (profile !== 'ideal' && profile !== 'realistic') return invalid('Unknown measurement profile.');
      return { type: 'profile', profile };
    }
    case 'recordFrequency': return { type: 'recordFrequency' };
    case 'recordMinimum': return { type: 'recordMinimum' };
    case 'reset': return { type: 'reset' };
    case 'submit': return {
      type: 'submit',
      f_Hz: numberIn(a['f_Hz'], Number.EPSILON, Number.MAX_SAFE_INTEGER),
      lambdaG_m: numberIn(a['lambdaG_m'], Number.EPSILON, Number.MAX_SAFE_INTEGER),
      fc_Hz: numberIn(a['fc_Hz'], Number.EPSILON, Number.MAX_SAFE_INTEGER),
    };
    default: return invalid('Unknown bench action.');
  }
}
