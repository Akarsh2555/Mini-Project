// @vitest-environment jsdom
import { applyRunActions, createRunConfig, engineSeedV1, replayRun, submitRun, type CutoffConfigSnapshot, type RunEvent } from '@lab/contracts';
import { Session } from '@lab/engine';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { CutoffBench, type CutoffBenchProps } from './CutoffBench';

const seed = '42';
const selected = createRunConfig('cutoff-frequency', 'ideal');
if (selected.experimentId !== 'cutoff-frequency') throw new Error('WR-90 config missing');
const config: CutoffConfigSnapshot = selected;

afterEach(cleanup);

function Fixture({ onSubmit }: { onSubmit?: CutoffBenchProps['submit'] }) {
  const log = useRef<RunEvent[]>([]);
  const revision = useRef(0);
  const [view, setView] = useState(() => replayRun(config, seed, [], 0));
  if (!('outputs' in view)) throw new Error('WR-90 readings missing');
  return <CutoffBench config={config} view={view} scope={<div>Live oscilloscope</div>} preview={() => {}} clearPreview={() => {}}
    readOnly={view.submission !== null} pending={false} reportUrl="/api/v1/runs/demo/report?format=csv"
    commit={(actions) => {
      const result = applyRunActions(config, seed, log.current, actions, ++revision.current);
      log.current.push(...result.events);
      setView(result.view);
    }}
    submit={(answers) => {
      onSubmit?.(answers);
      const result = submitRun(config, seed, log.current, answers, ++revision.current);
      log.current.push(...result.events);
      setView(result.view);
    }} />;
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
function numberField(label: string, value: string) {
  const field = screen.getByRole('spinbutton', { name: label });
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

it('assembles a connection manually and toggles and removes its flange from the keyboard', () => {
  render(<Fixture />);
  click('Place Klystron mount');
  click('Place Isolator');
  click('Output port of Klystron mount');
  click('Input port of Isolator');
  const loose = screen.getByRole('button', { name: 'Flange Klystron mount to Isolator, loose' });
  fireEvent.keyDown(loose, { key: 'Enter' });
  const bolted = screen.getByRole('button', { name: 'Flange Klystron mount to Isolator, bolted' });
  fireEvent.keyDown(bolted, { key: 'Delete' });
  expect(screen.queryByRole('button', { name: /Flange Klystron mount to Isolator/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Record frequency' }).hasAttribute('disabled')).toBe(true);
});

it('records the tuned frequency and adjacent minima and shows only a submitted grade', () => {
  const submission = vi.fn();
  render(<Fixture onSubmit={submission} />);
  click('Quick assemble (demo)');
  expect(screen.getByText('Bench assembled and bolted.')).toBeDefined();
  numberField('Beam voltage exact value', '300');
  numberField('Repeller voltage exact value', '-205');
  fireEvent.click(screen.getByRole('switch', { name: '1 kHz square-wave AM' }));

  // The reference fixture comes from the same ideal engine with a fixed seed.
  const session = new Session(config.config, engineSeedV1(seed), config.profile);
  session.do({ type: 'control', id: 'beamV', value: 300 }, 0.25);
  session.do({ type: 'control', id: 'repellerV', value: -205 }, 0.5);
  const truth = session.truth(0.5);
  const drum = session.models.wavemeter.drumForFreq_mm(truth.f_Hz, 0);
  numberField('Frequency meter drum exact value', drum.toFixed(2));
  click('Record frequency');
  click('Detune to zero');
  const minima = truth.minimaRuler_mm.filter(x => x > 5 && x < 140).slice(0, 2);
  expect(minima).toHaveLength(2);
  for (const position of minima) {
    numberField('Probe carriage exact value', position.toFixed(2));
    click('Record minimum');
  }
  const observations = screen.getAllByRole('table')[0];
  if (!observations) throw new Error('Observation table missing');
  expect(within(observations).getAllByRole('row')).toHaveLength(4);
  expect(screen.queryByText(/Within three standard deviations/)).toBeNull();
  numberField('Operating frequency f (GHz)', (truth.f_Hz / 1e9).toFixed(4));
  numberField('Guide wavelength λg (mm)', (truth.lambdaG_m * 1000).toFixed(3));
  numberField('Cutoff frequency f₍c₎ (GHz)', (truth.fc_Hz / 1e9).toFixed(4));
  click('Submit');
  expect(submission).toHaveBeenCalledOnce();
  expect(screen.getByText(/Within three standard deviations/)).toBeDefined();
  expect(screen.getByRole('link', { name: 'Download CSV' }).getAttribute('href')).toBe('/api/v1/runs/demo/report?format=csv');
});
