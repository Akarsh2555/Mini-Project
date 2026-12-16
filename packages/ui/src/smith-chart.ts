import { gammaFromNormalizedImpedance, type Complex } from '@lab/core';
import type { PracticalReadings } from '@lab/engine';

const axis = 140;
const origin = 160;
const point = ({ re, im }: Complex): [number, number] => [origin + re * axis, origin - im * axis];
const resistanceLevels = [0.2, 0.5, 1, 2, 5];
const reactanceLevels = [...resistanceLevels.map((level) => -level), ...resistanceLevels];

const resistanceCircles = resistanceLevels.map((resistance) => {
  const centre = origin + axis * resistance / (1 + resistance);
  const radius = axis / (1 + resistance);
  return `<circle cx="${centre}" cy="${origin}" r="${radius}"/>`;
}).join('');

const reactanceArcs = reactanceLevels.map((reactance) => {
  const vertices: string[] = [];
  for (let i = 0; i < 64; i++) {
    // Uniform steps in r/(r+1) resolve both small and large resistances on screen.
    const gamma = gammaFromNormalizedImpedance({ re: i / (64 - i), im: reactance });
    if (gamma) vertices.push(point(gamma).map((coordinate) => coordinate.toFixed(2)).join(','));
  }
  vertices.push(`${origin + axis},${origin}`);
  return `<polyline points="${vertices.join(' ')}"/>`;
}).join('');

const labels = [0, ...resistanceLevels].map((resistance) => {
  const gamma = gammaFromNormalizedImpedance({ re: resistance, im: 0 });
  return gamma ? `<text x="${point(gamma)[0]}" y="${origin + 12}">${resistance}</text>` : '';
}).join('') + reactanceLevels.map((reactance) => {
  const gamma = gammaFromNormalizedImpedance({ re: 0, im: reactance });
  if (!gamma) return '';
  const x = origin + gamma.re * (axis + 11);
  const y = origin - gamma.im * (axis + 11);
  return `<text x="${x}" y="${y + 3}">${reactance}</text>`;
}).join('');

const image = `<svg viewBox="0 0 320 320" role="img" aria-label="Smith chart of normalized impedance. Resistance increases from left to right. Reactance is positive above the horizontal axis and negative below it.">
  <circle class="smith-outline" cx="${origin}" cy="${origin}" r="${axis}"/>
  <g class="smith-grid">${resistanceCircles}${reactanceArcs}</g>
  <line class="smith-outline" x1="${origin - axis}" y1="${origin}" x2="${origin + axis}" y2="${origin}"/>
  <g class="smith-labels">${labels}<text x="${origin + axis + 10}" y="${origin + 3}">∞</text></g>
  <g class="smith-marker" data-smith-marker visibility="hidden">
    <circle data-smith-radius cx="${origin}" cy="${origin}" r="0"/>
    <line data-smith-angle x1="${origin}" y1="${origin}" x2="${origin}" y2="${origin}"/>
    <circle data-smith-point cx="${origin}" cy="${origin}" r="4.5"/>
  </g>
  <rect class="smith-reference" data-smith-reference x="0" y="0" width="8" height="8" visibility="hidden"/>
</svg>`;

const prompt = 'Enter the magnitude and phase you calculated from your measurements to plot a point.';

export function measuredSmithPoint(results: PracticalReadings): Complex | null {
  const re = results['gammaReal'];
  const im = results['gammaImag'];
  return typeof re === 'number' && typeof im === 'number' && Number.isFinite(re) && Number.isFinite(im) &&
    Math.hypot(re, im) <= 1 ? { re, im } : null;
}

export function mountSmithChart(container: HTMLElement, interactive: boolean) {
  container.innerHTML = `<figure class="smith-chart">
    <figcaption>Smith chart · normalized resistance and reactance</figcaption>
    ${interactive ? `<div class="smith-inputs">
      <label>Reflection magnitude |Γ|<input data-smith-magnitude type="number" min="0" max="1" step="any"></label>
      <label>Reflection phase (degrees)<input data-smith-phase type="number" step="any"></label>
    </div>` : ''}
    ${image}
    <p data-smith-status>${interactive ? prompt : ''}</p>
    ${interactive ? '<p class="sr-only" data-smith-announcement role="status"></p>' : ''}
  </figure>`;
  const magnitude = container.querySelector<HTMLInputElement>('[data-smith-magnitude]');
  const phase = container.querySelector<HTMLInputElement>('[data-smith-phase]');
  const marker = container.querySelector('[data-smith-marker]');
  const circle = container.querySelector('[data-smith-radius]');
  const ray = container.querySelector('[data-smith-angle]');
  const dot = container.querySelector('[data-smith-point]');
  const reference = container.querySelector('[data-smith-reference]');
  const status = container.querySelector<HTMLElement>('[data-smith-status]');
  const announcement = container.querySelector<HTMLElement>('[data-smith-announcement]');
  let verified: Complex | null = null;

  function draw(gamma: Complex | null, message: string) {
    marker?.setAttribute('visibility', gamma ? 'visible' : 'hidden');
    if (gamma) {
      const [x, y] = point(gamma);
      circle?.setAttribute('r', String(Math.hypot(gamma.re, gamma.im) * axis));
      ray?.setAttribute('x2', String(x));
      ray?.setAttribute('y2', String(y));
      dot?.setAttribute('cx', String(x));
      dot?.setAttribute('cy', String(y));
    }
    if (status && status.textContent !== message) status.textContent = message;
  }

  const update = (announce: boolean) => {
    const rho = magnitude?.valueAsNumber;
    const degrees = phase?.valueAsNumber;
    const hasEstimate = rho !== undefined && degrees !== undefined && Number.isFinite(rho) && Number.isFinite(degrees) && rho >= 0 && rho <= 1;
    reference?.setAttribute('visibility', hasEstimate && verified ? 'visible' : 'hidden');
    if (hasEstimate && verified) {
      const [x, y] = point(verified);
      reference?.setAttribute('x', String(x - 4));
      reference?.setAttribute('y', String(y - 4));
    }
    if (hasEstimate) {
      const angle = (degrees % 360) * Math.PI / 180;
      const estimate = `Your plotted point has magnitude ${rho.toFixed(4)} and phase ${degrees.toFixed(1)}°.`;
      draw({ re: rho * Math.cos(angle), im: rho * Math.sin(angle) }, verified ? `${estimate} The square marks the recorded point.` : estimate);
    } else if (verified) {
      const theta = Math.atan2(verified.im, verified.re) * 180 / Math.PI;
      draw(verified, `Recorded point. Reflection magnitude ${Math.hypot(verified.re, verified.im).toFixed(4)}, phase ${theta.toFixed(1)}°.`);
    } else {
      const invalid = rho !== undefined && Number.isFinite(rho) && (rho < 0 || rho > 1);
      draw(null, invalid ? 'Enter a reflection magnitude from 0 to 1.' : prompt);
    }
    if (announce && announcement && status && announcement.textContent !== status.textContent) {
      announcement.textContent = status.textContent;
    }
  };
  const preview = () => update(false);
  const settle = () => update(true);
  container.addEventListener('input', preview);
  container.addEventListener('change', settle);
  return {
    showMeasured(gamma: Complex | null) {
      verified = gamma;
      update(true);
    },
    dispose() {
      container.removeEventListener('input', preview);
      container.removeEventListener('change', settle);
      container.replaceChildren();
    },
  };
}
