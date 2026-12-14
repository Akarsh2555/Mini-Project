/**
 * Slotted-Line Bench Virtual Lab - application shell.
 *
 * The workflow mirrors the IITR Virtual Labs experiments: the student sees a bare test bench and a
 * menu of equipment at its side, places the parts on the bench one by one, wires them together, and
 * only then turns knobs and does the measurement.
 *
 * The UI owns NO physics. Positions on the bench are view state; everything that matters to the
 * physics (which parts are placed, how they are wired, whether a flange is bolted, every knob) is
 * sent to the Session as events, and every number shown comes back from the Session
 * (AGENT.md rule 3). Controls, parts and tasks are generated from config.json.
 */
import './styles.css';
import {
  parseConfig,
  type BenchAction,
  toCsv,
  type ExperimentConfig,
  type ControlConfig,
  type NoiseProfile,
  type PlacedComponent,
  type Link,
  type StageName,
  type ReportModel,
} from '@lab/engine';
import { hashString } from '@lab/core';
import { mountKnob, type KnobHandle } from './knob';
import { mountScope, scopeControls } from './scope-panel';
import { connectedBench, localBench, type BenchClient } from './bench-client';
import { CATALOG, DETECTOR_IMG, BENCH_W, BENCH_H, TABLE_Y, type CatalogEntry } from './catalog';
import rawConfig from '../../../experiments/cutoff-frequency/config.json';

declare const __LAB_HOSTED__: boolean;

let CFG: ExperimentConfig = parseConfig(rawConfig);

const COMPONENT_LABEL = new Map<string, string>(
  (rawConfig as { components: Array<{ id: string; label: string }> }).components.map((c) => [c.id, c.label]),
);
const labelOf = (id: string): string => COMPONENT_LABEL.get(id) ?? id;
const kindOf = (id: string): PlacedComponent['kind'] => CFG.components.find((c) => c.id === id)!.kind; // ids come from the catalogue

const OUTPUT_LABELS: Record<string, string> = {
  oscillating: 'oscillation',
  freq_Hz: 'frequency',
  sourcePower_W: 'power',
  detectorV_V: 'meter',
  acAmplitude_V: 'CRO',
  dcLevel_V: 'CRO',
  incidentPower_W: 'power',
  wavemeterT: 'dip',
  dip_dB: 'dip',
  probePower_W: 'probe power',
  xLoad_mm: 'load plane',
  klystronMode: 'active mode',
  supplyCurrent_A: 'supply current',
};

/** The reference bench, used by "Quick assemble". Signal order. */
const DEFAULT_CHAIN = ['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short'];

const GAP = 26; // minimum clearance between two parts on the bench, in bench units (room for a cable)
const BENCH_RIGHT = 960; // right edge of the tabletop in the bench illustration
const pct = (v: number, of: number): string => `${((v / of) * 100).toFixed(3)}%`;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A seed stable across reloads for the same student, so the bench reproduces (UI-14). */
function initialSeed(): number {
  const h = new URLSearchParams(location.hash.slice(1)).get('student');
  if (h) return hashString(h);
  const q = new URLSearchParams(location.search).get('seed');
  if (q && Number.isFinite(Number(q))) return Number(q) >>> 0;
  return hashString('demo-student');
}

interface Item {
  id: string;
  /** Left edge in bench units. Parts always stand on the table, so there is no y. */
  x: number;
}
interface Wire {
  from: string;
  to: string;
  bolted: boolean;
}

class Lab {

  private profile: NoiseProfile = 'realistic';
  private items: Item[] = [];
  private wires: Wire[] = [];
  /** Component whose OUTPUT port is armed, waiting for an input port to be chosen. */
  private pending: string | null = null;
  private checkMsg = '';
  private knobs = new Map<string, KnobHandle>();
  private refreshScope = (): void => {};
  private guideStage: StageName | null = null;
  private frameTimes: number[] = [];
  private lastAnnounce = new Map<string, { v: number; at: number }>();
  private benchEl!: HTMLElement;
  private drag: { id: string; offX: number } | null = null;
  private gesture: { from: string; sx: number; sy: number; moved: boolean } | null = null;

  constructor(private root: HTMLElement, private seed: number, private bench: BenchClient) {
    this.restoreBench();

    this.renderShell();
    this.renderPalette();
    this.renderBench();
    this.renderPanels();
    this.render();
    this.refreshScope = mountScope(this.root, () => ({
      ac_V: this.bench.view.outputs.acAmplitude_V,
      dc_V: this.bench.view.outputs.dcLevel_V,
      amOn: this.bench.view.controls['amOn'] === true,
    }), (ms) => {
      this.frameTimes.push(ms);
      if (this.frameTimes.length > 200) this.frameTimes.shift();
      this.publishFrameStats();
    });
    const current = this.root.querySelector<HTMLElement>('.scope-monitor');
    const compact = this.root.querySelector<HTMLElement>('[data-role="compact-current"]');
    if (current && compact) {
      const visibility = new IntersectionObserver(([entry]) => {
        if (entry) compact.hidden = entry.intersectionRatio >= 0.9;
      }, { threshold: 0.9 });
      visibility.observe(current);
    }
  }

  // ---- session sync --------------------------------------------------------

  private restoreBench(): void {
    let x = 10;
    this.items = this.bench.view.components.map(({ id }) => {
      const item = { id, x };
      x += this.widthOf(id) + GAP;
      return item;
    });
    this.wires = this.bench.view.links.map(({ from, to, bolted }) => ({ from, to, bolted }));
    this.profile = this.bench.view.profile;
  }

  private dispatch(actions: BenchAction[], after?: () => void): void {
    this.bench.dispatch(actions, (error) => {
      const status = this.root.querySelector<HTMLElement>('[data-role="service-status"]');
      if (status) status.textContent = error ?? '';
      if (error) {
        this.restoreBench();
        this.renderPalette();
        this.renderBench();
        this.renderPanels();
        this.announce(error, true);
      }
      this.profile = this.bench.view.profile;
      this.render();
      if (!error) after?.();
    });
  }

  /** Layout coordinates stay in the UI. The engine receives the physical connections. */
  private emitBench(): void {
    const comps: PlacedComponent[] = this.items.map((i) => ({ id: i.id, kind: kindOf(i.id) }));
    const links: Link[] = this.wires.map((w) => ({ from: w.from, to: w.to, bolted: w.bolted }));
    this.dispatch([{ type: 'place', components: comps }, { type: 'link', links }]);
  }

  private setControl(id: string, value: number | boolean): void {
    this.dispatch([{ type: 'control', id, value }]);
  }

  /** Placement or wiring changed: tell the engine and refresh everything that depends on it. */
  private benchChanged(): void {
    this.emitBench();
    this.renderPalette();
    this.renderBench();
    this.renderPanels();
    this.render();
  }

  // ---- placing parts -------------------------------------------------------

  private widthOf(id: string): number {
    return CATALOG[id]?.w ?? 80;
  }

  private isFree(id: string, x: number, w: number): boolean {
    if (x + w + GAP > BENCH_RIGHT) return false;
    return this.items.every((o) => o.id === id || x + w + GAP <= o.x || x >= o.x + this.widthOf(o.id) + GAP);
  }

  /** The free spot closest to `want`, so dropping a part on another one nudges it aside. */
  private nearestFree(id: string, w: number, want: number): number {
    const max = Math.max(4, BENCH_RIGHT - w - GAP);
    for (let d = 0; d <= BENCH_W; d += 4) {
      for (const s of d === 0 ? [0] : [d, -d]) {
        const x = clamp(want + s, 4, max);
        if (this.isFree(id, x, w)) return x;
      }
    }
    return clamp(want, 4, max);
  }

  private addComponent(id: string, xHint?: number): void {
    const e = CATALOG[id];
    if (!e || this.items.some((i) => i.id === id)) return;
    const want = xHint === undefined ? 10 : xHint - e.w / 2;
    this.items.push({ id, x: this.nearestFree(id, e.w, want) });
    this.pending = null;
    this.benchChanged();
    this.announce(`${labelOf(id)} placed on the bench.`, true);
  }

  private removeComponent(id: string): void {
    this.items = this.items.filter((i) => i.id !== id);
    this.wires = this.wires.filter((w) => w.from !== id && w.to !== id);
    if (this.pending === id) this.pending = null;
    this.benchChanged();
    this.announce(`${labelOf(id)} removed from the bench.`, true);
  }

  /** The reference set-up in one go: every part placed, wired and bolted. */
  private quickAssemble(): void {
    let x = 10;
    this.items = DEFAULT_CHAIN.map((id) => {
      const it = { id, x };
      x += this.widthOf(id) + GAP;
      return it;
    });
    this.wires = DEFAULT_CHAIN.slice(0, -1).map((from, i) => ({ from, to: DEFAULT_CHAIN[i + 1]!, bolted: true }));
    this.pending = null;
    this.benchChanged();
  }

  // ---- wiring --------------------------------------------------------------

  private connect(from: string, to: string): void {
    this.pending = null;
    if (from === to) return;
    const a = CATALOG[from];
    const b = CATALOG[to];
    if (!a?.hasOut || !b?.hasIn) return;
    if (this.wires.some((w) => w.from === from && w.to === to)) return;
    // A new joint starts loose: bolting it is a deliberate step (UAT-01).
    this.wires.push({ from, to, bolted: false });
    this.benchChanged();
    this.announce(`Connected ${labelOf(from)} to ${labelOf(to)}. The flange is loose: bolt it.`, true);
  }

  private toggleBolt(from: string, to: string): void {
    const w = this.wires.find((x) => x.from === from && x.to === to);
    if (!w) return;
    w.bolted = !w.bolted;
    this.emitBench();
    this.renderWires();
    this.render();
    this.announce(`Flange between ${labelOf(from)} and ${labelOf(to)} ${w.bolted ? 'bolted' : 'loosened'}.`, true);
  }

  private removeWire(from: string, to: string): void {
    this.wires = this.wires.filter((w) => !(w.from === from && w.to === to));
    this.benchChanged();
  }

  private checkConnections(): void {
    const top = this.bench.view.topology;
    if (this.items.length === 0) this.checkMsg = 'Nothing is on the bench yet.';
    else if (top.ok && top.allBolted && top.chain)
      this.checkMsg = `Connections are correct: ${top.chain.map(labelOf).join(' → ')}.`;
    else if (top.ok) this.checkMsg = 'The order is right, but at least one flange is still loose: click each red joint to bolt it.';
    else
      this.checkMsg = top.diagnostics
        .filter((d) => d.severity === 'error')
        .map((d) => d.message)
        .join(' ');
    this.render();
    this.announce(this.checkMsg, true);
  }

  private reset(): void {
    this.dispatch([{ type: 'reset' }], () => {
      this.restoreBench();
      this.pending = null;
      this.checkMsg = '';
      this.lastAnnounce.clear();
      this.renderPalette();
      this.renderBench();
      this.renderPanels();
      this.render();
      this.announce('Bench reset. Place components to begin.', true);
    });
  }

  private setProfile(profile: NoiseProfile): void {
    this.dispatch([{ type: 'profile', profile }], () => this.renderPanels());
  }

  // ---- shell ---------------------------------------------------------------

  private renderShell(): void {
    this.root.innerHTML = `
      <header class="topbar">
        <div class="brand">
          <h1>Slotted-Line Bench Virtual Lab</h1>
          <div class="sim-note">All instrument values are simulated from closed-form physics - not a real bench.</div>
        </div>
        <div class="meta">
          <span>Experiment: <b>cutoff frequency (WR-90)</b></span>
          <span>Seed: <b data-role="seed">${this.seed}</b></span>
          <span>Stage: <b data-role="stage">UNASSEMBLED</b></span>
          <div class="btn-row">
            <button data-action="profile-ideal" aria-pressed="false">Ideal</button>
            <button data-action="profile-realistic" aria-pressed="true">Realistic</button>
            <button data-action="reset">Reset</button>
          </div>
        </div>
      </header>

      <div class="page">
        <div class="workspace">
          <aside class="sidebar">
            <section class="panel guide-panel">
              <h2>Experiment steps</h2>
              <ol class="tasks" data-role="tasks"></ol>
            </section>
            <section class="panel palette-panel">
              <h2>Components</h2>
              <p class="menu-help">Click a part to put it on the bench, or drag it there.</p>
              <ul class="palette" data-role="palette"></ul>
              <div class="side-actions">
                <button data-action="check-connections">Check connections</button>
                <button class="primary" data-action="bolt-all">Quick assemble (demo)</button>
              </div>
            </section>
          </aside>

          <div class="stage">
            <section class="scope-dock scope-instrument" aria-label="Live oscilloscope and supply current">
              <div class="scope-face">
                <div class="scope-screen">
                  <canvas data-role="cro" width="720" height="220" aria-label="Oscilloscope trace"></canvas>
                  <i class="scope-cursor" data-role="scope-marker-a" hidden></i>
                  <i class="scope-cursor" data-role="scope-marker-b" hidden></i>
                </div>
                <div class="scope-instrument-strip">
                  <div class="scope-readings">
                    <strong data-role="scope-measure"></strong>
                    <span data-role="scope-scale"></span>
                    <span data-role="scope-delta"></span>
                  </div>
                  <div class="scope-monitor">
                    <span>Beam current <strong data-role="supply-current">0.000 mA</strong></span>
                    <span data-role="active-mode">Source idle</span>
                  </div>
                  <div class="scope-primary">
                    <div class="scope-adjustment"><div class="scope-dial" data-role="scope-dial-gain" title="CRO volts per division"></div><span>V/div</span></div>
                    <div class="scope-adjustment"><div class="scope-dial" data-role="scope-dial-time" title="CRO time per division"></div><span>Time/div</span></div>
                    <div class="scope-sweep"><button data-action="scope-run">Hold</button><span data-role="scope-status">Auto sweep</span></div>
                  </div>
                </div>
              </div>
              ${scopeControls}
            </section>
            <p class="service-status" data-role="service-status" role="status"></p>
            <section class="panel bench-panel">
              <h2>Test bench</h2>
              <div class="bench" data-role="bench">
                <svg class="bench-bg" viewBox="0 0 ${BENCH_W} ${BENCH_H}" preserveAspectRatio="none" aria-hidden="true">
                  <defs>
                    <pattern id="brick" width="64" height="32" patternUnits="userSpaceOnUse">
                      <rect width="64" height="32" fill="#e6e8ea"/>
                      <path d="M0 0H64M0 16H64M0 32H64M32 0V16M0 16V32M64 16V32" stroke="#c6cbcf" stroke-width="2" fill="none"/>
                    </pattern>
                    <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#000" stop-opacity=".14"/>
                    </linearGradient>
                    <linearGradient id="wood" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stop-color="#d9b77c"/><stop offset="1" stop-color="#b98e50"/>
                    </linearGradient>
                  </defs>
                  <rect width="${BENCH_W}" height="${TABLE_Y - 10}" fill="url(#brick)"/>
                  <rect width="${BENCH_W}" height="${TABLE_Y - 10}" fill="url(#shade)"/>
                  <g fill="#fff"><rect x="90" width="150" height="9"/><rect x="420" width="150" height="9"/><rect x="750" width="150" height="9"/></g>
                  <rect y="${TABLE_Y + 10}" width="${BENCH_W}" height="${BENCH_H - TABLE_Y - 10}" fill="#d3d6da"/>
                  <path d="M0 352H${BENCH_W}M0 388H${BENCH_W}" stroke="#bcc1c6" stroke-width="2"/>
                  <rect x="40" y="${TABLE_Y - 10}" width="920" height="20" rx="3" fill="url(#wood)" stroke="#8a6a37" stroke-width="1.5"/>
                  <rect x="40" y="${TABLE_Y + 10}" width="920" height="7" fill="#946f3a"/>
                  <rect x="78" y="${TABLE_Y + 17}" width="22" height="${BENCH_H - TABLE_Y - 17}" fill="#b78d4f"/>
                  <rect x="900" y="${TABLE_Y + 17}" width="22" height="${BENCH_H - TABLE_Y - 17}" fill="#b78d4f"/>
                </svg>
                <div class="bench-items" data-role="bench-items"></div>
                <svg class="bench-wires" viewBox="0 0 ${BENCH_W} ${BENCH_H}" preserveAspectRatio="none" data-role="wires"></svg>
              </div>
              <p class="bench-hint" data-role="hint" role="status"></p>
              <p class="check-result" data-role="check-result" role="status" hidden></p>
              <h3>Diagnostics</h3>
              <ul class="diag" data-role="diagnostics"></ul>
            </section>

            <section class="panel">
              <h2>Readouts</h2>
              <div class="readouts">
                <div class="readout"><div class="v" data-role="meter-value">0.00</div><div class="k">detector (mV)</div></div>
                <div class="readout"><div class="v" data-role="dip">0.00</div><div class="k">wavemeter dip (dB)</div></div>
                <div class="readout"><div class="v" data-role="power">0.0</div><div class="k">source power (mW)</div></div>
                <div class="readout"><div class="v" data-role="carriage">0.00</div><div class="k">carriage (mm)</div></div>
              </div>
              <div class="calibration-readouts">
                <span>Short travel <strong data-role="short-travel">0.00 mm</strong></span>
                <span>Drum <strong data-role="drum-reading">0.00 mm</strong></span>
                <span>Chart frequency <strong data-role="chart-frequency"></strong></span>
              </div>
            </section>

            <section class="panel">
              <h2>Instrument panels</h2>
              <div class="inst-grid" data-role="panels"></div>
            </section>
          </div>
        </div>

        <div class="lower">
          <section class="panel">
            <h2>Observations</h2>
            <div class="btn-row" style="margin-bottom:8px">
              <button data-action="record-frequency">Record frequency</button>
              <button data-action="record-minimum">Record minimum</button>
            </div>
            <div class="table-scroll">
              <table data-role="observations">
                <thead><tr><th>type</th><th>x / drum (mm)</th><th>reading (mV)</th><th>dip (dB)</th><th>t (s)</th></tr></thead>
                <tbody></tbody>
              </table>
            </div>
            <p data-role="obs-empty" class="empty-note">No observations yet.</p>
            <h3 style="margin-top:12px">Standing-wave pattern</h3>
            <svg class="sw-plot" data-role="sw-plot" viewBox="0 0 520 180" role="img" aria-label="Standing wave plot of recorded readings"></svg>
          </section>

          <section class="panel">
            <h2>Calculate and submit</h2>
            <div class="form-grid">
              <label for="in-f">Operating frequency f (GHz)</label>
              <input id="in-f" type="number" step="0.0001" data-input="f_Hz" />
              <label for="in-lg">Guide wavelength &lambda;_g (mm)</label>
              <input id="in-lg" type="number" step="0.001" data-input="lambdaG_m" />
              <label for="in-fc">Cutoff frequency f_c (GHz)</label>
              <input id="in-fc" type="number" step="0.0001" data-input="fc_Hz" />
            </div>
            <div class="btn-row" style="margin-top:10px">
              <button data-action="submit" class="primary">Submit</button>
              <button data-action="export-csv">Download CSV</button>
              <button data-action="export-report">Report (print)</button>
            </div>
            <div data-role="verdict-wrap"></div>
          </section>
        </div>

        <details class="drawer">
          <summary>Theory &amp; aim</summary>
          <div class="drawer-body">
            <p><b>Aim.</b> Determine the guide wavelength &lambda;_g and cutoff frequency f_c of a WR-90
            rectangular waveguide (dominant TE<sub>10</sub> mode) on a reflex-klystron slotted-line bench.</p>
            <p><b>Key relations.</b> &lambda;_c = 2a, so f_c = c/2a = 6.557 GHz for WR-90.
            Inside the guide <code>&lambda;_g = c / &radic;(f&sup2; &minus; f_c&sup2;)</code>, always longer than the
            free-space wavelength. Adjacent voltage minima are <code>&lambda;_g/2</code> apart, so
            <code>&lambda;_g = 2 &times; spacing</code>. From a measured f and &lambda;_g,
            <code>f_c = &radic;(f&sup2; &minus; (c/&lambda;_g)&sup2;)</code>.</p>
            <p><b>Method.</b> Build the bench, find a klystron mode, read f with the frequency meter (tune to its
            dip, then <i>detune</i>), locate successive minima on the slotted line approaching each from the same
            side, then compute &lambda;_g, &lambda;_0 and f_c. A short circuit gives the deepest minima.</p>
            <p>Golden values at 9.4 GHz: &lambda;_g = 44.51 mm, &lambda;_0 = 31.89 mm, f_c = 6.557 GHz.
            Your bench runs at its own frequency drawn from the seed, so your numbers will differ.</p>
          </div>
        </details>
      </div>

      <footer class="footer">&copy; 2026 Virtual Labs &mdash; Slotted-Line Bench (WR-90 cutoff frequency). Equipment images: IIT Roorkee Virtual Labs.</footer>
      <div class="compact-current" data-role="compact-current" hidden>Beam current <strong data-role="compact-current-value">0.000 mA</strong></div>
      <div data-role="live" aria-live="polite" class="sr-only"></div>
      <div id="report-view"></div>
    `;
    this.benchEl = this.root.querySelector<HTMLElement>('[data-role="bench"]')!; // created just above
    this.wireShell();
  }

  private wireShell(): void {
    const on = (sel: string, fn: () => void): void => {
      this.root.querySelector<HTMLButtonElement>(sel)?.addEventListener('click', fn);
    };
    on('[data-action="bolt-all"]', () => this.quickAssemble());
    on('[data-action="check-connections"]', () => this.checkConnections());
    on('[data-action="reset"]', () => this.reset());
    on('[data-action="profile-ideal"]', () => this.setProfile('ideal'));
    on('[data-action="profile-realistic"]', () => this.setProfile('realistic'));
    on('[data-action="record-frequency"]', () => this.recordFrequency());
    on('[data-action="record-minimum"]', () => this.recordMinimum());
    on('[data-action="submit"]', () => this.submit());
    on('[data-action="export-csv"]', () => this.exportCsv());
    on('[data-action="export-report"]', () => this.exportReport());


    this.wireBench();
  }

  // ---- the bench: events ---------------------------------------------------

  /** Bench units under a pointer. */
  private units(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = this.benchEl.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * BENCH_W) / r.width, y: ((e.clientY - r.top) * BENCH_H) / r.height };
  }

  private wireBench(): void {
    const bench = this.benchEl;

    // Drop from the menu.
    bench.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('text/x-vlab-part')) e.preventDefault();
    });
    bench.addEventListener('drop', (e) => {
      const id = e.dataTransfer?.getData('text/x-vlab-part');
      if (!id) return;
      e.preventDefault();
      this.addComponent(id, this.units(e).x);
    });

    // Remove button, ports and flange joints.
    bench.addEventListener('click', (e) => {
      const t = e.target as Element;
      const x = t.closest<HTMLElement>('[data-action="remove-component"]');
      if (x?.dataset['id']) return this.removeComponent(x.dataset['id']);
      const port = t.closest<HTMLElement>('[data-port]');
      const id = port?.dataset['id'];
      if (!port || !id) return;
      if (port.dataset['port'] === 'in') {
        if (this.pending) this.connect(this.pending, id);
      } else if (e.detail === 0) {
        // Keyboard activation; the mouse path is handled by the pointer gesture below.
        this.pending = this.pending === id ? null : id;
        this.renderBench();
        this.render();
      }
    });
    bench.addEventListener('click', (e) => {
      const g = (e.target as Element).closest<SVGGElement>('[data-role="flange"]');
      if (!g) return;
      const from = g.dataset['from'];
      const to = g.dataset['to'];
      if (!from || !to) return;
      if (e.shiftKey) this.removeWire(from, to);
      else this.toggleBolt(from, to);
    });
    bench.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      const g = t.closest<SVGGElement>('[data-role="flange"]');
      if (g) {
        const from = g.dataset['from'];
        const to = g.dataset['to'];
        if (!from || !to) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.toggleBolt(from, to);
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          this.removeWire(from, to);
        }
        return;
      }
      const item = t.closest<HTMLElement>('.item[data-id]');
      if (!item || t !== item) return;
      const id = item.dataset['id']!;
      const it = this.items.find((i) => i.id === id);
      if (!it) return;
      const step = e.shiftKey ? 40 : 8;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        it.x = this.nearestFree(id, this.widthOf(id), it.x + (e.key === 'ArrowRight' ? step : -step));
        this.renderBench();
        (this.benchEl.querySelector<HTMLElement>(`.item[data-id="${id}"]`))?.focus();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        this.removeComponent(id);
      }
    });

    // Drag a part along the table, or drag a wire from an output port.
    bench.addEventListener('pointerdown', (e) => {
      const t = e.target as Element;
      const out = t.closest<HTMLElement>('[data-port="out"]');
      if (out?.dataset['id']) {
        this.gesture = { from: out.dataset['id'], sx: e.clientX, sy: e.clientY, moved: false };
        return;
      }
      if (t.closest('button') || t.closest('[data-role="flange"]')) return;
      const item = t.closest<HTMLElement>('.item[data-id]');
      const id = item?.dataset['id'];
      const it = this.items.find((i) => i.id === id);
      if (!item || !id || !it) return;
      item.setPointerCapture(e.pointerId);
      item.classList.add('dragging');
      this.drag = { id, offX: this.units(e).x - it.x };
    });
    bench.addEventListener('pointermove', (e) => {
      if (this.drag) {
        const it = this.items.find((i) => i.id === this.drag!.id);
        if (!it) return;
        it.x = clamp(this.units(e).x - this.drag.offX, 4, BENCH_W - this.widthOf(it.id) - 4);
        const el = bench.querySelector<HTMLElement>(`.item[data-id="${it.id}"]`);
        if (el) el.style.left = pct(it.x, BENCH_W);
        this.renderWires();
      }
    });
    bench.addEventListener('pointerup', () => {
      if (!this.drag) return;
      const it = this.items.find((i) => i.id === this.drag!.id);
      this.drag = null;
      if (it) it.x = this.nearestFree(it.id, this.widthOf(it.id), it.x);
      this.renderBench();
    });
    window.addEventListener('pointermove', (e) => {
      const g = this.gesture;
      if (!g) return;
      if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 6) g.moved = true;
      if (g.moved) this.renderWires(this.units(e));
    });
    window.addEventListener('pointerup', (e) => {
      const g = this.gesture;
      if (!g) return;
      this.gesture = null;
      if (g.moved) {
        const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-port="in"]');
        this.pending = null;
        if (hit?.dataset['id']) this.connect(g.from, hit.dataset['id']);
        else {
          this.renderBench();
          this.render();
        }
      } else {
        // A plain click on an output port arms it; clicking it again disarms.
        this.pending = this.pending === g.from ? null : g.from;
        this.renderBench();
        this.render();
      }
    });
  }

  // ---- the menu ------------------------------------------------------------

  private thumb(e: CatalogEntry | undefined): string {
    if (!e) return '';
    return e.img ? `<img src="${e.img}" alt="" draggable="false" />` : (e.svg ?? '');
  }

  private renderPalette(): void {
    const host = this.root.querySelector<HTMLElement>('[data-role="palette"]');
    if (!host) return;
    host.innerHTML = CFG.components
      .map((c) => {
        const e = CATALOG[c.id];
        if (!e) return '';
        const placed = this.items.some((i) => i.id === c.id);
        return `<li><button class="pal-item${placed ? ' placed' : ''}" data-add="${c.id}"
            ${placed ? 'disabled' : 'draggable="true"'} aria-label="${placed ? `${labelOf(c.id)} is on the bench` : `Add ${labelOf(c.id)} to the bench`}">
          <span class="pal-thumb">${this.thumb(e)}</span>
          <span class="pal-text"><b>${labelOf(c.id)}</b><small>${e.blurb}</small></span>
          <span class="pal-state" aria-hidden="true">${placed ? '✓' : '+'}</span>
        </button></li>`;
      })
      .join('');
    host.querySelectorAll<HTMLButtonElement>('.pal-item').forEach((b) => {
      const id = b.dataset['add']!;
      b.addEventListener('click', () => this.addComponent(id));
      b.addEventListener('dragstart', (ev) => {
        ev.dataTransfer?.setData('text/x-vlab-part', id);
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy';
      });
    });
  }

  // ---- the bench: drawing --------------------------------------------------

  private itemTop(e: CatalogEntry): number {
    return TABLE_Y + 4 - e.h;
  }

  private portPos(id: string, which: 'in' | 'out'): { x: number; y: number } | null {
    const it = this.items.find((i) => i.id === id);
    const e = CATALOG[id];
    if (!it || !e) return null;
    return { x: which === 'in' ? it.x : it.x + e.w, y: this.itemTop(e) + e.h * 0.55 };
  }

  private renderBench(): void {
    const host = this.root.querySelector<HTMLElement>('[data-role="bench-items"]');
    if (!host) return;
    host.innerHTML = this.items
      .map((it) => {
        const e = CATALOG[it.id];
        if (!e) return '';
        const label = labelOf(it.id);
        const hasIn = this.wires.some((w) => w.to === it.id);
        const hasOut = this.wires.some((w) => w.from === it.id);
        return `<div class="item" data-role="component" data-id="${it.id}" tabindex="0" role="group"
            aria-label="${label}. Arrow keys move it along the bench, Delete removes it."
            style="left:${pct(it.x, BENCH_W)};top:${pct(this.itemTop(e), BENCH_H)};width:${pct(e.w, BENCH_W)};height:${pct(e.h, BENCH_H)}">
          <div class="item-media">${this.thumb(e)}</div>
          <span class="item-label">${label}</span>
          ${e.hasIn ? `<button class="port port-in${hasIn ? ' connected' : ''}" data-port="in" data-id="${it.id}"
              aria-label="Input port of ${label}${this.pending ? ' - press to connect the armed output here' : ''}"></button>` : ''}
          ${e.hasOut ? `<button class="port port-out${hasOut ? ' connected' : ''}${this.pending === it.id ? ' armed' : ''}" data-port="out" data-id="${it.id}"
              aria-pressed="${this.pending === it.id}" aria-label="Output port of ${label} - press to start a connection"></button>` : ''}
          <button class="item-x" data-action="remove-component" data-id="${it.id}" aria-label="Remove ${label} from the bench">&times;</button>
        </div>`;
      })
      .join('');
    this.renderWires();
  }

  private renderWires(rubberTo?: { x: number; y: number }): void {
    const svg = this.root.querySelector<SVGElement>('[data-role="wires"]');
    if (!svg) return;
    let html = '';
    const SAG = 26;
    for (const w of this.wires) {
      const a = this.portPos(w.from, 'out');
      const b = this.portPos(w.to, 'in');
      if (!a || !b) continue;
      const dx = clamp(Math.abs(b.x - a.x) / 3, 14, 90);
      const d = `M${a.x} ${a.y} C${a.x + dx} ${a.y + SAG} ${b.x - dx} ${b.y + SAG} ${b.x} ${b.y}`;
      // Cubic Bezier midpoint: (P0 + 3 P1 + 3 P2 + P3) / 8.
      const mx = (a.x + 3 * (a.x + dx) + 3 * (b.x - dx) + b.x) / 8;
      const my = (a.y + 3 * (a.y + SAG) + 3 * (b.y + SAG) + b.y) / 8;
      const fl = `${labelOf(w.from)} to ${labelOf(w.to)}`;
      html += `<path d="${d}" class="wire-shadow"/><path d="${d}" class="wire"/>
        <g data-role="flange" data-from="${w.from}" data-to="${w.to}" data-bolted="${w.bolted}" tabindex="0" role="button"
           aria-label="Flange ${fl}, ${w.bolted ? 'bolted' : 'loose'}. Enter toggles, Delete removes the wire." class="joint ${w.bolted ? 'bolted' : 'loose'}">
          <rect x="${mx - 11}" y="${my - 11}" width="22" height="22" rx="3"/>
          ${w.bolted
            ? `<path d="M${mx - 5} ${my} l4 4 l7 -8" class="glyph"/>`
            : `<path d="M${mx} ${my - 6} v7" class="glyph"/><circle cx="${mx}" cy="${my + 5}" r="1.6" class="glyph-dot"/>`}
        </g>`;
    }
    if (this.gesture?.moved && rubberTo) {
      const a = this.portPos(this.gesture.from, 'out');
      if (a) html += `<line x1="${a.x}" y1="${a.y}" x2="${rubberTo.x}" y2="${rubberTo.y}" class="rubber"/>`;
    }
    svg.innerHTML = html;
  }

  // ---- instrument panels ---------------------------------------------------

  private renderPanels(): void {
    const host = this.root.querySelector<HTMLElement>('[data-role="panels"]');
    if (!host) return;
    this.knobs.clear();
    host.innerHTML = '';
    let any = false;
    for (const comp of CFG.components) {
      if (!this.items.some((i) => i.id === comp.id)) continue;
      const ctrls = CFG.controls.filter((c) => c.component === comp.id);
      if (ctrls.length === 0) continue;
      any = true;
      const panel = document.createElement('section');
      panel.className = 'inst';
      panel.dataset['component'] = comp.id;
      panel.innerHTML = `<header class="inst-head"><span class="inst-thumb">${this.thumb(CATALOG[comp.id])}</span><h3>${labelOf(comp.id)}</h3></header>`;
      const body = document.createElement('div');
      body.className = 'inst-body';
      for (const c of ctrls) body.appendChild(this.buildControl(c));
      panel.appendChild(body);
      host.appendChild(panel);
    }
    if (!any)
      host.innerHTML = `<p class="inst-empty">The control panel of each instrument appears here once you put it on the bench.</p>`;
  }

  private affectsText(c: ControlConfig): string {
    const seen = new Set<string>();
    const names = c.affects.map((a) => OUTPUT_LABELS[a] ?? a).filter((x) => (seen.has(x) ? false : (seen.add(x), true)));
    return 'changes ' + names.join(', ');
  }

  private buildControl(c: ControlConfig): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'ctrl';
    if (c.id === 'detectorPlunger_mm') {
      const t = document.createElement('div');
      t.className = 'ctrl-thumb';
      t.innerHTML = `<img src="${DETECTOR_IMG}" alt="" draggable="false" />`;
      wrap.appendChild(t);
    }
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = `${c.label}${c.unit ? ` (${c.unit})` : ''}`;
    wrap.appendChild(label);
    const current = this.bench.view.controls[c.id];

    if (c.kind === 'mode') {
      const select = document.createElement('select');
      select.dataset['role'] = 'mode-select';
      select.setAttribute('aria-label', c.label);
      select.addEventListener('change', () => this.setControl(c.id, Number(select.value)));
      wrap.appendChild(select);
      this.renderModeChoices(select);
    } else if (c.kind === 'switch') {
      const btn = document.createElement('button');
      btn.className = 'switch';
      btn.dataset['control'] = c.id;
      btn.setAttribute('role', 'switch');
      btn.setAttribute('aria-checked', String(typeof current === 'boolean' ? current : Boolean(c.default)));
      btn.setAttribute('aria-label', c.label);
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('aria-checked') !== 'true';
        btn.setAttribute('aria-checked', String(next));
        this.setControl(c.id, next);
      });
      wrap.appendChild(btn);
    } else {
      const hostEl = document.createElement('div');
      hostEl.className = 'knob-host';
      hostEl.dataset['control'] = c.id;
      hostEl.innerHTML = `<div class="knob"></div><div class="knob-readout"></div>`;
      wrap.appendChild(hostEl);
      const start = typeof current === 'number' ? current : typeof c.default === 'number' ? c.default : 0;
      const handle = mountKnob(
        hostEl,
        {
          id: c.id,
          label: c.label,
          unit: c.unit ?? '',
          min: c.min ?? 0,
          max: c.max ?? 1,
          step: c.step ?? 1,
          pageStep: c.pageStep ?? (c.step ?? 1) * 10,
          value: start,
          ...(c.turns !== undefined ? { turns: c.turns } : {}),
          ...(c.id === 'shortPos_mm' ? { linear: true } : {}),
        },
        (v) => this.setControl(c.id, v),
      );
      this.knobs.set(c.id, handle);
      if (c.id === 'shortPos_mm' || c.kind === 'drum') {
        const zero = document.createElement('button');
        zero.type = 'button';
        zero.className = 'instrument-zero';
        zero.textContent = c.kind === 'drum' ? 'Detune to zero' : 'Return to zero';
        zero.addEventListener('click', () => {
          const value = c.min ?? 0;
          handle.set(value);
          this.setControl(c.id, value);
        });
        wrap.appendChild(zero);
      }
    }
    const aff = document.createElement('div');
    aff.className = 'affects';
    aff.textContent = c.id === 'shortPos_mm'
      ? 'Slide the plunger horizontally. Hold Shift for fine motion.'
      : c.kind === 'drum' ? 'Turn the drum. Hold Shift while dragging for fine tuning.' : this.affectsText(c);
    wrap.appendChild(aff);
    return wrap;
  }

  // ---- measurement actions -------------------------------------------------

  private recordFrequency(): void {
    this.dispatch([{ type: 'recordFrequency' }], () => {
      const f = this.bench.view.freq.at(-1);
      if (f) this.announce(`Frequency recorded: ${(f.f_user_Hz / 1e9).toFixed(4)} GHz at drum ${f.drum_mm.toFixed(2)} mm.`, true);
    });
  }

  private recordMinimum(): void {
    this.dispatch([{ type: 'recordMinimum' }], () => {
      const reading = this.bench.view.readings.at(-1);
      if (reading) this.announce(`Minimum recorded at ${reading.x_mm.toFixed(2)} mm.`, true);
    });
  }

  private submit(): void {
    const f = this.readInput('f_Hz') * 1e9;
    const lg = this.readInput('lambdaG_m') * 1e-3;
    const fc = this.readInput('fc_Hz') * 1e9;
    if (![f, lg, fc].every((v) => Number.isFinite(v) && v > 0)) {
      this.announce('Enter f, lambda_g and f_c as positive numbers before submitting.', true);
      return;
    }
    this.dispatch([{ type: 'submit', f_Hz: f, lambdaG_m: lg, fc_Hz: fc }], () => {
      this.announce(`Submitted. Grade: ${this.bench.view.submission?.result.grade ?? 'fail'}.`, true);
    });
  }

  private readInput(name: string): number {
    const el = this.root.querySelector<HTMLInputElement>(`input[data-input="${name}"]`);
    return el ? Number(el.value) : NaN;
  }

  private exportCsv(): void {
    const csv = toCsv(this.bench.view.report);
    this.download(`slotted-line-${this.seed}.csv`, csv, 'text/csv');
  }

  private download(filename: string, text: string, mime: string): void {
    // Blob + object URL: no network, works offline and inside the iframe.
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  private exportReport(): void {
    const model = this.bench.view.report;
    const view = this.root.querySelector<HTMLElement>('#report-view');
    if (view) view.innerHTML = this.reportHtml(model);
    window.print();
  }

  // ---- render --------------------------------------------------------------

  private render(): void {
    const o = this.bench.view.outputs;
    const stage = this.bench.view.stage;
    const set = (sel: string, text: string): void => {
      const el = this.root.querySelector(sel);
      if (el) el.textContent = text;
    };
    set('[data-role="stage"]', stage);
    set('[data-role="seed"]', String(this.seed));
    const meterV = this.bench.view.meter_V * 1e3;
    set('[data-role="meter-value"]', meterV.toFixed(2));
    set('[data-role="dip"]', o.dip_dB.toFixed(2));
    set('[data-role="power"]', (o.sourcePower_W * 1e3).toFixed(1));
    const current = o.supplyCurrent_A < 1 ? `${(o.supplyCurrent_A * 1000).toFixed(3)} mA` : `${o.supplyCurrent_A.toFixed(4)} A`;
    set('[data-role="supply-current"]', current);
    set('[data-role="compact-current-value"]', current);
    set('[data-role="active-mode"]', o.klystronMode === null ? 'Source idle' : `Mode ${o.klystronMode} active`);
    const short_mm = Number(this.bench.view.controls['shortPos_mm']);
    set('[data-role="short-travel"]', `${short_mm.toFixed(2)} mm`);
    set('[data-role="drum-reading"]', `${Number(this.bench.view.controls['wavemeterDrum_mm']).toFixed(2)} mm`);
    set('[data-role="chart-frequency"]', `${(this.bench.view.drumFrequency_Hz / 1e9).toFixed(4)} GHz`);
    this.benchEl.style.setProperty('--short-shift', `${-short_mm / 6}px`);
    const mode = this.root.querySelector<HTMLSelectElement>('[data-role="mode-select"]');
    if (mode) this.renderModeChoices(mode);
    this.refreshScope();
    set('[data-role="carriage"]', Number(this.bench.view.controls['carriage_mm']).toFixed(2));

    const chk = this.root.querySelector<HTMLElement>('[data-role="check-result"]');
    if (chk) {
      chk.textContent = this.checkMsg;
      chk.hidden = this.checkMsg === '';
    }
    this.renderProfileButtons();
    this.renderHint(stage);
    this.renderDiagnostics();
    this.renderObservations();
    this.renderTasks(stage);
    this.renderStandingWave();
    this.renderVerdict();
    this.updateActionAvailability();
    this.announceMeter(meterV);
  }

  /** One sentence telling the student the next sensible step, derived from the bench and the stage. */
  private renderHint(stage: StageName): void {
    const el = this.root.querySelector<HTMLElement>('[data-role="hint"]');
    if (!el) return;
    const top = this.bench.view.topology;
    let msg: string;
    if (this.items.length === 0) msg = 'Choose equipment from the menu on the left and put it on the bench, one part at a time.';
    else if (this.pending) msg = `Now click the green INPUT port of the part that ${labelOf(this.pending)} should feed.`;
    else if (this.wires.length === 0) msg = 'Connect the parts: click the orange OUTPUT port of one part, then the green INPUT port of the next.';
    else if (!top.ok) msg = 'The bench is not complete yet - see the diagnostics below.';
    else if (!top.allBolted) msg = 'Correctly wired. Now click each red joint to bolt its flange.';
    else if (stage === 'ASSEMBLED') msg = 'Bench assembled. Switch the klystron on: set the beam voltage, then sweep the repeller voltage to find a mode.';
    else if (stage === 'SOURCE_OSCILLATING') msg = 'The source is running. Tune the frequency meter until the signal dips, then press "Record frequency".';
    else if (stage === 'WAVEMETER_TUNED') msg = 'Detune the frequency meter, then move the probe carriage and record at least two voltage minima, 5 mm or more apart.';
    else if (stage === 'MINIMA_LOCATED') msg = 'Work out λ_g = 2 × spacing and f_c, then submit your results.';
    else msg = 'Experiment complete. Download the CSV or the report.';
    el.textContent = msg;
  }

  private renderProfileButtons(): void {
    this.root.querySelector('[data-action="profile-ideal"]')?.setAttribute('aria-pressed', String(this.profile === 'ideal'));
    this.root.querySelector('[data-action="profile-realistic"]')?.setAttribute('aria-pressed', String(this.profile === 'realistic'));
  }

  private updateActionAvailability(): void {
    const a = this.bench.view.allowed;
    const dis = (sel: string, enabled: boolean): void => {
      const el = this.root.querySelector<HTMLButtonElement>(sel);
      if (el) el.disabled = !enabled;
    };
    dis('[data-action="record-frequency"]', a.recordFrequency);
    dis('[data-action="record-minimum"]', a.recordMinimum);
    dis('[data-action="submit"]', a.submit);
  }

  private renderDiagnostics(): void {
    const host = this.root.querySelector<HTMLElement>('[data-role="diagnostics"]');
    if (!host) return;
    const top = this.bench.view.topology;
    const out: string[] = [];
    // A reversed isolator is NOT a topology fault: the physics is 40 dB of reverse loss, computed in
    // the model with no special case. The student is still told why the signal vanished.
    if (this.bench.view.controls['isolatorReversed'] === true) {
      out.push(
        `<li class="warning" data-code="isolator-reversed"><span class="tag">Info</span>The isolator is reversed: about 40 dB of reverse loss, so the signal is buried in noise. Flip it back to pass power forward.</li>`,
      );
    }
    for (const d of this.items.length === 0 ? [] : top.diagnostics)
      out.push(
        `<li class="${d.severity}" data-code="${d.code}"><span class="tag">${d.severity === 'error' ? 'Error' : 'Warning'}</span>${this.esc(d.message)}</li>`,
      );
    if (out.length === 0) {
      out.push(
        this.items.length > 0 && top.ok && top.allBolted
          ? `<li class="ok" data-code="ok"><span class="tag">OK</span>Bench assembled and bolted.</li>`
          : `<li class="warning" data-code="none"><span class="tag">Info</span>Place the parts, connect them in order and bolt every flange.</li>`,
      );
    }
    host.innerHTML = out.join('');
  }

  private renderObservations(): void {
    const host = this.root.querySelector<HTMLElement>('[data-role="observations"] tbody');
    if (!host) return;
    const rows: string[] = [];
    for (const r of this.bench.view.readings)
      rows.push(`<tr data-type="reading"><td>minimum</td><td>${r.x_mm.toFixed(2)}</td><td>${(r.reading_V * 1e3).toFixed(2)}</td><td></td><td>${r.t.toFixed(1)}</td></tr>`);
    for (const f of this.bench.view.freq)
      rows.push(`<tr data-type="frequency"><td>frequency</td><td>${f.drum_mm.toFixed(2)}</td><td>${(f.f_user_Hz / 1e9).toFixed(4)} GHz</td><td>${f.dip_dB.toFixed(2)}</td><td>${f.t.toFixed(1)}</td></tr>`);
    // One <tr> per observation (DOM contract); the empty message lives in a sibling note.
    host.innerHTML = rows.join('');
    const empty = this.root.querySelector<HTMLElement>('[data-role="obs-empty"]');
    if (empty) empty.hidden = rows.length > 0;
  }

  private renderModeChoices(select: HTMLSelectElement): void {
    const selected = Number(this.bench.view.controls['klystronMode'] ?? -1);
    const modes = this.bench.view.modes;
    const options = [new Option('Automatic', '-1'), ...modes.map(({ mode, centre_V }) =>
      new Option(`Mode ${mode} (near ${centre_V.toFixed(1)} V)`, String(mode)))];
    if (selected >= 0 && !modes.some(({ mode }) => mode === selected)) {
      const unavailable = new Option(`Mode ${selected} (outside repeller range)`, String(selected));
      unavailable.disabled = true;
      options.push(unavailable);
    }
    const key = options.map((option) => option.text).join('|');
    if (select.dataset['choices'] !== key) {
      select.dataset['choices'] = key;
      select.replaceChildren(...options);
    }
    select.value = String(selected);
  }

  private renderTasks(stage: StageName): void {
    const host = this.root.querySelector<HTMLElement>('[data-role="tasks"]');
    if (!host || stage === this.guideStage) return;
    this.guideStage = stage;
    const reached = CFG.tasks.findIndex((task) => task.stage === stage);
    host.innerHTML = CFG.tasks.map((task, i) => {
      const done = i <= reached;
      const current = i === reached + 1;
      const status = done ? 'Done' : current ? 'Next' : 'Upcoming';
      const steps = (task.steps ?? []).map((step) => `<li>${this.esc(step)}</li>`).join('');
      return `<li class="${done ? 'done' : ''} ${current ? 'current' : ''}" ${current ? 'aria-current="step"' : ''}>
        <details ${current ? 'open' : ''}><summary><strong>${this.esc(task.title)}</strong> <small>${status}</small></summary>
        <ol>${steps}</ol></details></li>`;
    }).join('');
  }

  private renderStandingWave(): void {
    const svg = this.root.querySelector<SVGElement>('[data-role="sw-plot"]');
    if (!svg) return;
    const W = 520;
    const H = 180;
    const pad = 24;
    const readings = this.bench.view.readings;
    let body = `<line x1="${pad}" y1="${H - pad}" x2="${W - 6}" y2="${H - pad}" stroke="#7d8790"></line>`;
    body += `<line x1="${pad}" y1="6" x2="${pad}" y2="${H - pad}" stroke="#7d8790"></line>`;
    body += `<text x="${W / 2}" y="${H - 4}" text-anchor="middle" fill="#3b4754" font-size="11">carriage position (mm)</text>`;
    const sub = this.bench.view.submission;
    if (readings.length >= 1) {
      const xs = readings.map((r) => r.x_mm);
      const minX = Math.min(...xs) - 5;
      const maxX = Math.max(...xs) + 5;
      const maxV = Math.max(...readings.map((r) => r.reading_V), 1e-9);
      const sx = (x: number): number => pad + ((x - minX) / Math.max(maxX - minX, 1e-6)) * (W - pad - 8);
      const sy = (v: number): number => H - pad - (v / maxV) * (H - pad - 10);
      if (sub) {
        // After a submission, overlay the engine's own standing-wave model (no physics in the UI).
        const samples = this.bench.view.curve;
        const modelMax = Math.max(1e-9, ...samples.map(({ v }) => v));
        const pts = samples.map((sample) => `${sx(sample.x).toFixed(1)},${sy((sample.v / modelMax) * maxV).toFixed(1)}`);
        body += `<polyline points="${pts.join(' ')}" fill="none" stroke="#0b5cad" stroke-width="1.5" opacity="0.7"></polyline>`;
      }
      for (const r of readings) body += `<circle cx="${sx(r.x_mm).toFixed(1)}" cy="${sy(r.reading_V).toFixed(1)}" r="3.5" fill="#1b7f3b"></circle>`;
      body += `<text x="${pad}" y="14" fill="#3b4754" font-size="11">${sub ? 'measured points + model curve' : 'measured points'}</text>`;
    } else {
      body += `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#3b4754" font-size="12">Record minima to plot the standing wave.</text>`;
    }
    svg.innerHTML = body;
  }

  private renderVerdict(): void {
    const host = this.root.querySelector<HTMLElement>('[data-role="verdict-wrap"]');
    if (!host) return;
    const sub = this.bench.view.submission;
    if (!sub) {
      host.innerHTML = '';
      return;
    }
    const r = sub.result;
    const pct2 = (x: number): string => Number.isFinite(x) ? `${(x * 100).toFixed(2)}%` : '—';
    const checks = r.checks
      .map(
        (c) =>
          `<tr><td>${c.id}</td><td>${this.fmtCheck(c.id, c.user)}</td><td>${this.fmtCheck(c.id, c.truth)}</td><td>${pct2(c.relErr)}</td><td>&plusmn;${pct2(c.passBand)}</td><td><span class="st ${c.status}">${c.status}</span></td></tr>`,
      )
      .join('');
    const hints = r.hints.length
      ? `<ul class="hints" data-role="hints">${r.hints.map((h) => `<li data-code="${h.code}"><span class="code">${h.code}</span>${this.esc(h.message)}</li>`).join('')}</ul>`
      : `<ul class="hints" data-role="hints"></ul>`;
    host.innerHTML = `
      <div class="verdict ${r.grade}" data-role="verdict">${r.grade.toUpperCase()}${r.grade === 'gold' ? ' - within 3-sigma of truth' : r.grade === 'pass' ? ' - within the spec band' : ' - outside tolerance'}</div>
      <div class="table-scroll checks"><table>
        <thead><tr><th>quantity</th><th>you</th><th>truth</th><th>error</th><th>pass band</th><th>status</th></tr></thead>
        <tbody>${checks}</tbody>
      </table></div>
      ${hints}`;
  }

  private fmtCheck(id: string, v: number): string {
    if (!Number.isFinite(v)) return '-';
    if (id === 'lambdaG') return `${(v * 1e3).toFixed(3)} mm`;
    return `${(v / 1e9).toFixed(4)} GHz`;
  }

  // ---- announcements (aria-live, settled values only) ----------------------

  private announce(msg: string, force = false): void {
    const el = this.root.querySelector<HTMLElement>('[data-role="live"]');
    if (!el || !force) return;
    el.textContent = '';
    void el.offsetWidth;
    el.textContent = msg;
  }

  private announceMeter(mV: number): void {
    const el = this.root.querySelector<HTMLElement>('[data-role="live"]');
    if (!el) return;
    const prev = this.lastAnnounce.get('meter');
    // Announce only a settled change (> 2 %) and at most about once per logical second.
    if (!prev || (Math.abs(mV - prev.v) > Math.abs(prev.v) * 0.02 + 0.01 && this.bench.view.now - prev.at >= 1)) {
      this.lastAnnounce.set('meter', { v: mV, at: this.bench.view.now });
      el.textContent = `Detector ${mV.toFixed(1)} millivolts`;
    }
  }

  // ---- scope loop ----------------------------------------------------------

  private publishFrameStats(): void {
    if (this.frameTimes.length < 5) return;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    (globalThis as unknown as { __labFrameStats?: { median_ms: number; p95_ms: number } }).__labFrameStats = {
      median_ms: sorted[Math.floor(sorted.length / 2)]!,
      p95_ms: sorted[Math.floor(sorted.length * 0.95)]!,
    };
  }

  // ---- report html ---------------------------------------------------------

  private reportHtml(m: ReportModel): string {
    const rows = (arr: string[][]): string => arr.map((r) => `<tr>${r.map((c) => `<td>${this.esc(c)}</td>`).join('')}</tr>`).join('');
    const obs = [
      ...m.observations.frequency.map((f) => ['frequency', `${f.drum_mm.toFixed(2)} mm`, `${(f.f_user_Hz / 1e9).toFixed(4)} GHz`, `${f.dip_dB.toFixed(2)} dB`]),
      ...m.observations.readings.map((r) => ['minimum', `${r.x_mm.toFixed(2)} mm`, `${(r.reading_V * 1e3).toFixed(2)} mV`, '']),
    ];
    const calc = m.calculations
      ? `<h3>Calculations</h3><table>
          <tr><td>f</td><td>${(m.calculations.f_Hz / 1e9).toFixed(4)} GHz</td></tr>
          <tr><td>lambda_0</td><td>${(m.calculations.lambda0_m * 1e3).toFixed(3)} mm</td></tr>
          <tr><td>lambda_g</td><td>${(m.calculations.lambdaG_m * 1e3).toFixed(3)} mm</td></tr>
          <tr><td>f_c</td><td>${(m.calculations.fc_Hz / 1e9).toFixed(4)} GHz</td></tr></table>`
      : '<p>No submission yet.</p>';
    const verif = m.verification
      ? `<h3>Verification: ${m.verification.grade.toUpperCase()}</h3><table>
          <thead><tr><th>quantity</th><th>you</th><th>truth</th><th>error</th><th>status</th></tr></thead>
          <tbody>${m.verification.checks
            .map((c) => `<tr><td>${c.id}</td><td>${this.fmtCheck(c.id, c.user)}</td><td>${this.fmtCheck(c.id, c.truth)}</td><td>${(c.relErr * 100).toFixed(2)}%</td><td>${c.status}</td></tr>`)
            .join('')}</tbody></table>
          ${m.verification.hints.length ? `<h3>Hints</h3><ul>${m.verification.hints.map((h) => `<li><b>${h.code}</b>: ${this.esc(h.message)}</li>`).join('')}</ul>` : ''}`
      : '';
    return `
      <h1>Slotted-Line Bench Virtual Lab - Report</h1>
      <p>Experiment: ${this.esc(m.header.experiment)} &middot; Seed: ${m.header.seed} &middot; Profile: ${this.esc(m.header.profile)}
         &middot; Student: ${this.esc(m.header.studentId)}<br>Log hash: ${m.header.logHash} &middot; ${m.header.events} events</p>
      <p><b>Bench:</b> ${m.bench.chain ? m.bench.chain.join(' &rarr; ') : 'not assembled'} (terminal: ${m.bench.terminal ?? '-'})</p>
      <h3>Observations</h3>
      <table><thead><tr><th>type</th><th>position</th><th>value</th><th>dip</th></tr></thead><tbody>${rows(obs)}</tbody></table>
      ${calc}
      ${verif}
      <p style="margin-top:16px;color:#555;font-size:12px">All values are simulated from closed-form physics. This report regenerates identically from the same seed and event log.</p>`;
  }

  private esc(s: string): string {
    return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
  }
}

const mount = document.getElementById('app');
if (mount) {
  const seed = initialSeed();
  if (__LAB_HOSTED__) {
    mount.textContent = 'Connecting to the bench…';
    const start = (): void => {
      void connectedBench(seed).then(({ bench, config }) => {
        CFG = config;
        new Lab(mount, seed, bench);
      }).catch(() => {
        mount.textContent = 'The bench server is unavailable. ';
        const retry = document.createElement('button');
        retry.textContent = 'Reconnect';
        retry.addEventListener('click', start, { once: true });
        mount.appendChild(retry);
      });
    };
    start();
  } else new Lab(mount, seed, localBench(CFG, seed));
}
