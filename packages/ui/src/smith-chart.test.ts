// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { measuredSmithPoint, mountSmithChart } from './smith-chart';

it('plots signed phase from keyboard-entry fields and marks the checked measurement separately', () => {
  const host = document.createElement('div');
  const chart = mountSmithChart(host, true);
  const magnitude = host.querySelector<HTMLInputElement>('[data-smith-magnitude]');
  const phase = host.querySelector<HTMLInputElement>('[data-smith-phase]');
  const dot = host.querySelector('[data-smith-point]');
  const reference = host.querySelector('[data-smith-reference]');
  if (!magnitude || !phase || !dot || !reference) throw new Error('Smith chart controls and markers are required.');

  expect(host.querySelector('[data-smith-marker]')?.getAttribute('visibility')).toBe('hidden');
  magnitude.value = '0.5';
  phase.value = '-90';
  phase.dispatchEvent(new Event('input', { bubbles: true }));
  expect(Number(dot.getAttribute('cx'))).toBeCloseTo(160);
  expect(Number(dot.getAttribute('cy'))).toBeCloseTo(230);
  expect(host.querySelector('[role=status]')?.textContent).toBe('');
  phase.dispatchEvent(new Event('change', { bubbles: true }));
  expect(host.querySelector('[role=status]')?.textContent).toContain('-90.0°');

  chart.showMeasured(measuredSmithPoint({ gammaReal: 0.3, gammaImag: 0.4 }));
  expect(reference.getAttribute('visibility')).toBe('visible');
  expect(Number(reference.getAttribute('x'))).toBeCloseTo(198);
  expect(Number(reference.getAttribute('y'))).toBeCloseTo(100);
  expect(host.querySelector('[role=status]')?.textContent).toContain('The square marks the recorded point.');

  chart.dispose();
  expect(host.childElementCount).toBe(0);
});
