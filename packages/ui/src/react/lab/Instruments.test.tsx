// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Knob } from './Instruments';

afterEach(cleanup);

it('commits arrows, fine and coarse steps, end stops and clamps with an accessible reading', () => {
  const commit = vi.fn<(value: number) => void>();
  render(<Knob id="carriage_mm" label="Probe carriage" value={1} min={0} max={10} step={0.01} pageStep={1}
    unit="mm" linear onCommit={commit} />);
  const slider = screen.getByRole('slider', { name: 'Probe carriage' });
  slider.focus();
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  fireEvent.keyDown(slider, { key: 'ArrowUp', shiftKey: true });
  fireEvent.keyDown(slider, { key: 'PageUp' });
  fireEvent.keyDown(slider, { key: 'PageDown' });
  fireEvent.keyDown(slider, { key: 'ArrowLeft', shiftKey: true });
  fireEvent.keyDown(slider, { key: 'ArrowDown' });
  fireEvent.keyDown(slider, { key: 'End' });
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  fireEvent.keyDown(slider, { key: 'Home' });
  fireEvent.keyDown(slider, { key: 'ArrowLeft' });
  expect(commit.mock.calls.flat()).toEqual([1.01, 1.11, 2.11, 1.11, 1.01, 1, 10, 0]);
  expect(slider.getAttribute('aria-valuetext')).toBe('0.00 mm');
  expect(screen.getByRole('status').textContent).toBe('Probe carriage 0.00 mm');
  expect(document.activeElement).toBe(slider);
});

it('shows the authoritative knob value after reconciliation and ignores new edits when read-only', () => {
  const commit = vi.fn<(value: number) => void>();
  const spec = { id: 'beam', label: 'Beam voltage', min: 0, max: 300, step: 0.25, unit: 'V', onCommit: commit };
  const { rerender } = render(<Knob {...spec} value={250} />);
  const slider = screen.getByRole('slider', { name: 'Beam voltage' });
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  expect(commit.mock.calls.flat()).toEqual([250.25]);
  expect(slider.getAttribute('aria-valuetext')).toBe('250.25 V');
  rerender(<Knob {...spec} value={249.5} disabled />);
  expect(slider.getAttribute('aria-valuenow')).toBe('249.5');
  expect(slider.getAttribute('aria-valuetext')).toBe('249.50 V');
  fireEvent.keyDown(slider, { key: 'Home' });
  expect(commit).toHaveBeenCalledTimes(1);
  expect(slider.getAttribute('aria-disabled')).toBe('true');
});
