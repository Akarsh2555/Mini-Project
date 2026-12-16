import definitions from '../../../experiments/practical-benches.json' with { type: 'json' };
import type { PracticalId, PracticalValues } from './practical';

export interface PracticalAnswer {
  key: string;
  relative: number;
  absolute: number;
}

export interface PracticalCheck {
  key: string;
  expected: number;
  submitted: number;
  passed: boolean;
}

export interface PracticalBenchState {
  installed: readonly string[];
  ready: boolean;
  connections: readonly { from: number; to: number; bolted: boolean }[];
}

export const answerControl = (key: string): string => `answer:${key}`;
export const checkRecord = 'verify-calculations';

export function practicalBench(id: PracticalId) {
  const recipe: {
    through: readonly string[];
    branches: readonly (readonly string[])[];
    powerOff: PracticalValues;
    answers: readonly PracticalAnswer[];
  } = definitions[id];
  const wires = recipe.through.slice(1).map((to, i) => ({ from: recipe.through[i] ?? '', to }));
  for (const [from, to] of recipe.branches) if (from && to) wires.push({ from, to });
  const devices = [...new Set([...recipe.through, ...wires.flatMap(({ from, to }) => [from, to])])];
  return { ...recipe, devices, wires };
}

export function benchState(id: PracticalId, values: PracticalValues): PracticalBenchState {
  const { devices, wires } = practicalBench(id);
  const installed = devices.filter((device) => values[`bench:place:${device}`] === 1);
  const connections = wires.flatMap(({ to }, i) => {
    const from = (values[`bench:wire:${i}`] ?? 0) - 1;
    const origin = wires[from];
    return origin && installed.includes(origin.from) && installed.includes(to)
      ? [{ from, to: i, bolted: values[`bench:bolt:${i}`] === 1 }] : [];
  });
  return { installed, connections, ready: installed.length === devices.length &&
    connections.length === wires.length && connections.every(({ from, to, bolted }) => from === to && bolted) };
}

export function setupChanged(id: PracticalId, values: PracticalValues, control: string, value: number): PracticalValues {
  const { devices, wires } = practicalBench(id);
  const { installed, connections } = benchState(id, values);
  if (control === 'bench:assemble' && value === 1) {
    return { ...values, ...Object.fromEntries(devices.map((device) => [`bench:place:${device}`, 1])),
      ...Object.fromEntries(wires.flatMap((_, index) => [[`bench:wire:${index}`, index + 1], [`bench:bolt:${index}`, 1]])) };
  }
  const [, type, key] = control.split(':');
  if (type === 'place' && key && devices.includes(key) && (value === 0 || value === 1)) {
    const next = { ...values, [control]: value };
    if (value === 0) for (const { from, to } of connections) {
      if (wires[from]?.from === key || wires[to]?.to === key) {
        next[`bench:wire:${to}`] = 0;
        next[`bench:bolt:${to}`] = 0;
      }
    }
    return next;
  }
  const input = Number(key);
  if (key === undefined || !Number.isInteger(input) || !wires[input]) throw new RangeError('Unknown bench socket.');
  if (type === 'bolt' && (value === 0 || value === 1)) {
    if (!connections.some(({ to }) => to === input)) throw new RangeError('Connect the cable before bolting this joint.');
    return { ...values, [control]: value };
  }
  if (type === 'wire' && Number.isInteger(value)) {
    if (value === 0) return { ...values, [control]: 0, [`bench:bolt:${input}`]: 0 };
    const from = wires[value - 1]?.from;
    const to = wires[input]?.to;
    if (!from || !to || from === to || !installed.includes(from) || !installed.includes(to)) {
      throw new RangeError('Connect an installed output to an input on another instrument.');
    }
    if (connections.some((wire) => wire.from === value - 1 && wire.to !== input)) {
      throw new RangeError('Disconnect the cable already on this output first.');
    }
    return { ...values, [control]: value, [`bench:bolt:${input}`]: 0 };
  }
  throw new RangeError('Unknown bench action.');
}
