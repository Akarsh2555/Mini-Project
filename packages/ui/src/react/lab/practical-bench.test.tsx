// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { applyRunActions, createRunConfig, replayRun, submitRun, type ExperimentId, type RunEvent } from '@lab/contracts';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { PracticalBench } from './PracticalBench';

const runSeed = '42';
afterEach(cleanup);

function Fixture({ experimentId }: { experimentId: ExperimentId }) {
  const config = createRunConfig(experimentId);
  if (config.experimentId === 'cutoff-frequency') throw new Error('A practical is required.');
  const log = useRef<RunEvent[]>([]);
  const [view, setView] = useState(() => replayRun(config, runSeed, [], 0));
  const [submitted, setSubmitted] = useState(false);
  if (!('values' in view)) throw new Error('Practical readings unavailable.');
  return <PracticalBench config={config} view={view} pending={false} readOnly={submitted} preview={() => {}} clearPreview={() => {}}
    commit={(actions) => {
      const executed = applyRunActions(config, runSeed, log.current, actions, view.revision + 1);
      log.current.push(...executed.events);
      setView(executed.view);
    }} submit={(answers) => {
      const executed = submitRun(config, runSeed, log.current, answers, view.revision + 1);
      log.current.push(...executed.events);
      setView(executed.view);
      setSubmitted(true);
    }} reportUrl="/api/v1/runs/test/report?format=csv" />;
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const exactNumber = (control: string, value: number) => {
  const field = screen.getByRole('spinbutton', { name: new RegExp(`${control}.*exact value`, 'i') });
  fireEvent.change(field, { target: { value: String(value) } });
  fireEvent.blur(field);
};

describe('NV9004 practical benches', () => {
  it.each([
    ['klystron-tuning', 'Find the CW power peak'],
    ['waveguide-measurement', 'Tune the source'],
    ['swr-reflection', 'Prepare the source and load'],
    ['smith-impedance', 'Assemble and tune the bench'],
  ] as const)('uses the configured stage and instrument palette for %s', (experimentId, title) => {
    render(<Fixture experimentId={experimentId} />);
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next step' }) as HTMLButtonElement).disabled).toBe(true);
    const hint = document.querySelector('[data-practical="bench-hint"]');
    expect(hint?.textContent).toContain('instruments placed');
    click('Place Klystron supply');
    click('Place Isolator');
    fireEvent.click(screen.getByText('Connection guide and flange controls'));
    const guide = within(document.querySelector('details') ?? document.body);
    fireEvent.click(guide.getByRole('button', { name: 'Select Klystron supply output for Isolator' }));
    fireEvent.click(guide.getByRole('button', { name: 'Connect to Isolator input' }));
    expect(guide.getByText(/Klystron supply · Loose/)).toBeTruthy();
    fireEvent.click(guide.getByRole('button', { name: 'Bolt Isolator flange' }));
    expect(guide.getByText(/Klystron supply · Bolted/)).toBeTruthy();
    click('Quick assemble (demo)');
    expect(hint?.textContent).toBe('Bench assembled and bolted.');
  });

  it('captures TE₁₀ measurements, submits display units as SI, and exposes the server CSV', () => {
    render(<Fixture experimentId="waveguide-measurement" />);
    click('Quick assemble (demo)');
    fireEvent.change(screen.getByLabelText('Klystron supply'), { target: { value: '1' } });
    exactNumber('Beam Voltage', 300);
    exactNumber('Repeller Voltage', -205);
    fireEvent.change(screen.getByLabelText('Modulation'), { target: { value: '1' } });
    click('Record working source');
    click('Next step');
    exactNumber('Carriage', 102.48);
    exactNumber('Frequency meter drum', 11.64);
    click('Record frequency');
    click('Next step');
    exactNumber('Frequency meter drum', 0);
    exactNumber('Carriage', 113.32);
    click('Record first minimum');
    exactNumber('Carriage', 91.65);
    click('Record next minimum');
    click('Next step');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Guide wavelength (mm)' }), { target: { value: '43.34' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Free-space wavelength (mm)' }), { target: { value: '31.45375' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Frequency from probe spacing (GHz)' }), { target: { value: '9.53121546' } });
    click('Submit calculations');
    expect(screen.getAllByText(/is within tolerance/)).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Download CSV' }).getAttribute('href')).toBe('/api/v1/runs/test/report?format=csv');
  });
});
