import { practicalBench, type PracticalAction, type PracticalId, type PracticalSnapshot } from '@lab/engine';
import { benchBackdrop } from './bench-art';
import { BENCH_H, BENCH_W, CATALOG, DETECTOR_IMG, TABLE_Y } from './catalog';
import { escapeHtml } from './markup';

export const instrumentNames: Readonly<Record<string, string>> = {
  klystron: 'Klystron supply', isolator: 'Isolator', wavemeter: 'Frequency meter', attenuator: 'Variable attenuator',
  slotted: 'Slotted line', short: 'Movable short', detector: 'Crystal detector', meter: 'Measurement meter',
  tuner: 'S-S tuner', matched: 'Matched load',
};

export function imagery(device: string): string {
  const part = CATALOG[device];
  const img = device === 'detector' ? DETECTOR_IMG : part?.img;
  if (img) return `<img src="${img}" alt="" draggable="false">`;
  if (part?.svg) return part.svg;
  return `<span class="bench-device-face" data-device-face="${device}" aria-hidden="true"></span>`;
}

export function practicalBenchMarkup(id: PracticalId): string {
  return `<section class="panel bench-panel" data-practical="bench-state" data-ready="false">
    <h2>Test bench</h2>
    <div class="bench practical-bench-scene">
      ${benchBackdrop(id)}
      <svg class="bench-wires" viewBox="0 0 ${BENCH_W} ${BENCH_H}" preserveAspectRatio="none" data-practical="wires" aria-hidden="true"></svg>
      <div class="bench-items" data-practical="apparatus"></div>
    </div>
    <p class="bench-hint" data-practical="bench-hint" role="status"></p>
    <details class="practical-connections"><summary>Connection guide and flange controls</summary><ol data-practical="connections"></ol></details>
  </section>`;
}

export const practicalPalette = `<section class="panel palette-panel"><h2>Components</h2>
  <p class="menu-help">Place the instruments. Select an output, select its input, then bolt the joint.</p>
  <ul class="palette" data-practical="palette"></ul>
  <div class="side-actions"><button data-action="practical-check">Check connections</button>
    <button class="primary" data-action="practical-assemble">Quick assemble (demo)</button></div></section>`;

export function mountPracticalBench(root: HTMLElement, id: PracticalId, snapshot: () => PracticalSnapshot,
  dispatch: (action: PracticalAction) => void): () => void {
  const { devices, wires, through } = practicalBench(id);
  const branch = devices.filter((device) => !through.includes(device));
  const x = (device: string): number => {
    const index = through.indexOf(device);
    return index >= 0 ? 86 + (828 * index) / Math.max(1, through.length - 1) : 197 + 195 * branch.indexOf(device);
  };
  const y = (device: string) => through.includes(device) ? TABLE_Y - 99 : TABLE_Y - 234;
  const portY = (device: string, position: number) => y(device) + BENCH_H * 0.23 * position / 100;
  const outputPosition = (index: number) => {
    const source = wires[index]?.from;
    const outputs = wires.flatMap(({ from }, i) => from === source ? [i] : []);
    return outputs.length === 1 ? 55 : 40 + 23 * outputs.indexOf(index);
  };
  const pct = (value: number, basis: number) => `${100 * value / basis}%`;
  const deviceLabel = (device: string) => instrumentNames[device] ?? device;
  const get = (role: string) => root.querySelector<HTMLElement>(`[data-practical="${role}"]`);
  let output: number | null = null;
  let rendered = '';

  function paint(): void {
    const bench = snapshot().bench;
    if (!bench) return;
    const key = JSON.stringify({ bench, output });
    if (key === rendered) return;
    rendered = key;
    const active = document.activeElement as HTMLElement | null;
    const focusAttr = ['data-setup-device', 'data-output', 'data-input', 'data-flange', 'data-unplug'].find((attr) => active?.hasAttribute(attr));
    const focusValue = focusAttr && active?.getAttribute(focusAttr);
    const state = get('bench-state');
    if (state) state.dataset['ready'] = String(bench.ready);
    const byInput = new Map(bench.connections.map((connection) => [connection.to, connection]));
    const byOutput = new Map(bench.connections.map((connection) => [connection.from, connection]));
    const placed = new Set(bench.installed);
    const palette = get('palette');
    if (palette) palette.innerHTML = devices.map((device) => `<li><button class="pal-item${placed.has(device) ? ' placed' : ''}" data-setup-device="${device}" aria-pressed="${placed.has(device)}" aria-label="${placed.has(device) ? 'Remove' : 'Place'} ${escapeHtml(deviceLabel(device))}"><span class="pal-thumb">${imagery(device)}</span><span class="pal-text"><b>${escapeHtml(deviceLabel(device))}</b></span><span class="pal-state" aria-hidden="true">${placed.has(device) ? '✓' : '+'}</span></button></li>`).join('');
    const apparatus = get('apparatus');
    if (apparatus) apparatus.innerHTML = bench.installed.map((device) => {
      const portIn = wires.findIndex(({ to }) => to === device);
      const outputs = wires.flatMap(({ from }, index) => from === device ? [index] : []);
      return `<div class="item practical-apparatus" style="left:${pct(x(device), BENCH_W)};top:${pct(y(device), BENCH_H)}"><div class="item-media">${imagery(device)}</div><span class="item-label">${escapeHtml(deviceLabel(device))}</span>
        ${portIn < 0 ? '' : `<button class="port port-in${byInput.has(portIn) ? ' connected' : ''}" data-input="${portIn}" aria-label="${escapeHtml(`${deviceLabel(device)} input`)}"></button>`}
        ${outputs.map((index, i) => `<button class="port port-out${byOutput.has(index) ? ' connected' : ''}${index === output ? ' armed' : ''}" style="top:${outputPosition(index)}%" data-output="${index}" aria-pressed="${index === output}" aria-label="${escapeHtml(`${deviceLabel(device)} output${outputs.length > 1 ? ` ${i + 1}` : ''}`)}"></button>`).join('')}
      </div>`;
    }).join('');
    const svg = root.querySelector<SVGElement>('[data-practical="wires"]');
    if (svg) svg.innerHTML = bench.connections.map(({ from, to, bolted }) => {
      const a = wires[from]?.from;
      const b = wires[to]?.to;
      if (!a || !b) return '';
      const x1 = x(a) + 45, x2 = x(b) - 45, yy1 = portY(a, outputPosition(from)), yy2 = portY(b, 55);
      const d = `M${x1} ${yy1} C${(x1 + x2) / 2} ${yy1 + 26},${(x1 + x2) / 2} ${yy2 + 26},${x2} ${yy2}`;
      return `<path class="wire-shadow" d="${d}"/><path class="wire-main" d="${d}" stroke="${bolted ? '#167252' : '#a7422e'}"/><circle cx="${x2}" cy="${yy2}" r="6" fill="${bolted ? '#167252' : '#a7422e'}"/>`;
    }).join('');
    const list = get('connections');
    if (list) list.innerHTML = wires.map(({ from, to }, n) => {
      const link = byInput.get(n);
      const linkFrom = link ? wires[link.from]?.from : undefined;
      const linkText = link ? `${linkFrom ? deviceLabel(linkFrom) : 'Output'} · ${link.bolted ? 'Bolted' : 'Loose'}` : 'Unconnected';
      return `<li><span><strong>${escapeHtml(deviceLabel(from))} → ${escapeHtml(deviceLabel(to))}</strong><small>${escapeHtml(linkText)}</small></span>
        <button data-output="${n}" aria-pressed="${output === n}" ${placed.has(from) ? '' : 'disabled'}>Output</button>
        <button data-input="${n}" ${placed.has(to) ? '' : 'disabled'}>Input</button>
        <button data-flange="${n}" aria-pressed="${Boolean(link?.bolted)}" ${link ? '' : 'disabled'}>${link?.bolted ? 'Loosen' : 'Bolt'}</button>
        <button data-unplug="${n}" ${link ? '' : 'disabled'} aria-label="Disconnect ${escapeHtml(deviceLabel(to))}">Disconnect</button></li>`;
    }).join('');
    const hint = get('bench-hint');
    if (hint) hint.textContent = bench.ready ? 'Bench assembled and bolted.' : output !== null ? 'Select the input that receives this output.'
      : `${bench.installed.length} of ${devices.length} instruments placed · ${bench.connections.filter((link) => link.bolted && link.from === link.to).length} of ${wires.length} joints ready.`;
    if (focusAttr && focusValue) {
      const candidates = [...root.querySelectorAll<HTMLButtonElement>(`[${focusAttr}="${focusValue}"]`)];
      const section = active?.closest('.practical-connections');
      candidates.find((button) => (!section || section.contains(button)) && !button.disabled && button.getClientRects().length)?.focus({ preventScroll: true });
    }
  }

  root.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('button');
    const bench = snapshot().bench;
    if (!button || !bench) return;
    const { setupDevice, action } = button.dataset;
    const control = (id: string, value: number) => dispatch({ type: 'control', id: `bench:${id}`, value });
    if (setupDevice) { output = null; control(`place:${setupDevice}`, bench.installed.includes(setupDevice) ? 0 : 1); return; }
    if (action === 'practical-assemble') { output = null; control('assemble', 1); return; }
    if (action === 'practical-check') {
      const hint = get('bench-hint');
      if (hint) hint.textContent = bench.ready ? 'Connections verified. Start the source.'
        : bench.connections.some(({ from, to }) => from !== to) ? 'A cable is on the wrong input. Use the connection guide to rewire it.'
        : 'Place all components, connect the ports in the guide, and bolt each joint.';
      return;
    }
    const out = button.dataset['output'];
    const input = button.dataset['input'];
    const flange = button.dataset['flange'];
    const unplug = button.dataset['unplug'];
    if (out !== undefined) { output = +out; paint(); }
    else if (input !== undefined && output !== null) { const from = output; output = null; control(`wire:${input}`, from + 1); }
    else if (flange !== undefined) control(`bolt:${flange}`, bench.connections.some((wire) => wire.to === +flange && wire.bolted) ? 0 : 1);
    else if (unplug !== undefined) control(`wire:${unplug}`, 0);
  });
  return paint;
}
