/**
 * UI-01 .. UI-16: browser acceptance cases from the test suite.
 *
 * Every case drives the page the way a student would - keys and pointer, never internal calls -
 * and the page is opened from file:// so the offline rule is exercised at the same time.
 * Selectors come from docs/UI-DOM-CONTRACT.md.
 *
 * Usage: node tools/uicheck.mjs [--headed]
 */
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openExperiment } from './browser-experiment.mjs';

const FILE = resolve('dist/simulation/index.html');
if (!existsSync(FILE)) {
  console.error('BLOCKED: dist/simulation/index.html not found - run `npm run build:offline` first');
  process.exit(2);
}
const URL_ = pathToFileURL(FILE).href;
const headed = process.argv.includes('--headed');

const results = [];
const record = (id, name, ok, detail = '') => {
  results.push({ id, name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${name}${detail ? '  [' + detail + ']' : ''}`);
};
const close = (a, b, tol) => Math.abs(a - b) <= tol;

const browser = await chromium.launch({ headless: !headed });

/** A fresh page with error and network capture starts on the catalogue. */
async function freshCatalogue(viewport) {
  const ctx = await browser.newContext({ viewport });
  const errors = [];
  const requests = [];
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('file://') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    requests.push(u);
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });
  await page.goto(URL_);
  return { ctx, page, errors, requests };
}

async function freshPage(viewport = { width: 1280, height: 900 }) {
  const state = await freshCatalogue(viewport);
  const { page } = state;
  await openExperiment(page, 'cutoff-frequency');
  // The lab starts with a bare bench: controls only exist for equipment that has been placed.
  await page.click('[data-action="bolt-all"]');
  await page.waitForSelector('[data-control="beamV"]', { timeout: 15000 });
  return state;
}

const sliderValue = (page, id) =>
  page.getAttribute(`[data-control="${id}"]`, 'aria-valuenow').then(Number);
const sliderText = (page, id) => page.getAttribute(`[data-control="${id}"]`, 'aria-valuetext');

async function press(page, id, key, times = 1) {
  await page.focus(`[data-control="${id}"]`);
  for (let i = 0; i < times; i++) await page.keyboard.press(key);
}

/** Assemble, bolt and switch the source on, entirely from the keyboard-reachable buttons. */
async function bringUp(page) {
  await page.click('[data-action="bolt-all"]');
  await page.focus('[data-control="beamV"]');
  await page.keyboard.press('End'); // 300 V
  // Repeller to the mode centre near -205 V: start at -10 V, PageDown (5 V) x 39 = -205 V.
  await page.focus('[data-control="repellerV"]');
  for (let i = 0; i < 39; i++) await page.keyboard.press('PageDown');
  await page.click('[data-control="amOn"]');
  await page.waitForTimeout(150);
}

// ---------------------------------------------------------------- UI-01 .. UI-04 (beam knob)
{
  const { ctx, page, errors } = await freshPage();
  await page.focus('[data-control="beamV"]');
  await page.keyboard.press('Home');
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight'); // 0 -> 10 V
  const at10 = await sliderValue(page, 'beamV');
  await page.keyboard.press('ArrowRight');
  const at11 = await sliderValue(page, 'beamV');
  record('UI-01', 'Arrow key steps the beam knob by 1 V', at10 === 10 && at11 === 11, `${at10} -> ${at11} V`);

  await page.keyboard.press('Shift+ArrowRight');
  const at21 = await sliderValue(page, 'beamV');
  record('UI-02', 'Shift+arrow steps ten times', at21 === 21, `11 -> ${at21} V`);

  await page.keyboard.press('Home');
  await page.keyboard.press('PageUp');
  const page1 = await sliderValue(page, 'beamV');
  record('UI-03', 'PageUp takes one page step', page1 === 10, `0 -> ${page1} V`);

  await page.keyboard.press('End');
  const atMax = await sliderValue(page, 'beamV');
  const textMax = await sliderText(page, 'beamV');
  await page.keyboard.press('Home');
  const atMin = await sliderValue(page, 'beamV');
  await page.keyboard.press('End');
  for (let i = 0; i < 30; i++) await page.keyboard.press('PageUp');
  const clamped = await sliderValue(page, 'beamV');
  record(
    'UI-04',
    'Ends and clamp',
    atMax === 300 && /^300\s*V$/.test(String(textMax).trim()) && atMin === 0 && clamped === 300,
    `max ${atMax} ("${textMax}"), min ${atMin}, clamped ${clamped}`,
  );

  // ------------------------------------------------------------------------------ UI-05 (CRO)
  await bringUp(page);
  const t0 = Date.now();
  await page.waitForTimeout(1500);
  const perf = await page.evaluate(() => globalThis.__labFrameStats ?? null);
  const painted = await page.evaluate(() => {
    const c = document.querySelector('canvas[data-role="cro"]');
    if (!c) return false;
    const g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return true;
    return false;
  });
  const median = perf ? perf.median_ms : null;
  const p95 = perf ? perf.p95_ms : null;
  record(
    'UI-05',
    'CRO draws within the frame budget',
    painted && median !== null && p95 !== null && p95 < 16,
    `painted=${painted}, median ${median?.toFixed(2)} ms, p95 ${p95?.toFixed(2)} ms, budget 16 ms, ${Date.now() - t0} ms wall`,
  );

  record('UI-06', 'No page or console errors during UI-01..UI-05', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ------------------------------------------------------------------- UI-07 (every control reachable)
{
  const { ctx, page, errors } = await freshPage();
  const expected = await page.evaluate(() =>
    [...document.querySelectorAll('[data-control]')].map((e) => e.getAttribute('data-control')),
  );
  await page.evaluate(() => document.body.focus());
  await page.keyboard.press('Tab');
  const seen = [];
  for (let i = 0; i < 120; i++) {
    const id = await page.evaluate(() => document.activeElement?.getAttribute?.('data-control') ?? null);
    if (id && !seen.includes(id)) seen.push(id);
    if (seen.length === expected.length) break;
    await page.keyboard.press('Tab');
  }
  const focusRing = await page.evaluate(() => {
    const el = document.querySelector('[data-control="beamV"]');
    el.focus();
    const s = getComputedStyle(el, ':focus-visible');
    const o = getComputedStyle(el);
    return (s.outlineStyle !== 'none' && s.outlineWidth !== '0px') || o.outlineStyle !== 'none' || !!o.boxShadow;
  });
  record(
    'UI-07',
    'Every config control takes focus by Tab, with a focus ring',
    seen.length === expected.length && expected.length === 10 && focusRing,
    `${seen.length}/${expected.length} controls reached, focus ring ${focusRing}`,
  );

  // ----------------------------------------------------------------------- UI-08 (fine controls)
  await press(page, 'carriage_mm', 'Home');
  await press(page, 'carriage_mm', 'ArrowRight');
  const a = await sliderValue(page, 'carriage_mm');
  await page.keyboard.press('Shift+ArrowRight');
  const b = await sliderValue(page, 'carriage_mm');
  await page.keyboard.press('PageUp');
  const c = await sliderValue(page, 'carriage_mm');
  const txt = await sliderText(page, 'carriage_mm');
  record(
    'UI-08',
    'Carriage vernier: 0.01 / 0.10 / 1.00 mm steps, two decimals',
    close(a, 0.01, 1e-9) && close(b, 0.11, 1e-9) && close(c, 1.11, 1e-9) && /\d+\.\d{2}\s*mm/.test(String(txt)),
    `${a} -> ${b} -> ${c} mm, text "${txt}"`,
  );
  record('UI-06b', 'No errors during UI-07..UI-08', errors.length === 0, errors.slice(0, 2).join(' | '));
  await ctx.close();
}

// -------------------------------------------------------------- UI-09 (CRO follows the physics)
{
  const { ctx, page } = await freshPage();
  await bringUp(page);
  const read = () => page.textContent('[data-role="meter-value"]').then((t) => parseFloat(t));
  const before = await read();
  await press(page, 'attenuatorDial_dB', 'PageUp', 2); // +10 dB
  await page.waitForTimeout(120);
  const after = await read();
  const fell = after < before;

  // Tune the frequency meter to its dip. The dip is only f/Q ~ 0.045 mm of drum wide, so it must
  // be approached slowly - exactly as a student turns the drum watching the readout. We drive the
  // knob's own ArrowRight handler (0.01 mm per step) through the X-band part of the range and read
  // the dip readout, which reflects the real physics at each drum setting.
  await page.focus('[data-control="wavemeterDrum_mm"]');
  const dipScan = await page.evaluate(async () => {
    const knob = document.querySelector('[data-control="wavemeterDrum_mm"]');
    const dipEl = document.querySelector('[data-role="dip"]');
    const fire = (key) => knob.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const read = () => parseFloat(dipEl.textContent);
    knob.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    // Skip to the X-band part of the drum (resonance sits near 5-15 mm): 300 x 0.01 mm = 3 mm.
    for (let i = 0; i < 300; i++) fire('ArrowRight');
    let best = 0;
    for (let i = 0; i < 1300; i++) {
      fire('ArrowRight'); // 0.01 mm
      const d = read();
      if (Number.isFinite(d) && d > best) best = d;
      if (best >= 1.5) break;
    }
    return best;
  });
  const bestDip = dipScan;
  const dipOk = bestDip >= 1.5 && bestDip <= 3.0;

  await page.click('[data-control="amOn"]'); // AM off
  await page.waitForTimeout(250);
  const flat = await page.evaluate(() => {
    const c = document.querySelector('canvas[data-role="cro"]');
    const g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height).data;
    // The canvas is transparent and only the trace is painted on it, so every opaque pixel is trace.
    // A flat DC line occupies very few distinct rows.
    const rows = new Set();
    for (let x = 0; x < c.width; x += 4) {
      for (let y = 0; y < c.height; y++) {
        const i = (y * c.width + x) * 4;
        if (d[i + 3] > 100) rows.add(y);
      }
    }
    return rows.size;
  });
  record(
    'UI-09',
    'Trace falls with attenuation, dips 1.5-3.0 dB at resonance, flat DC line with AM off',
    fell && dipOk && flat > 0 && flat < 40,
    `meter ${before.toFixed(2)} -> ${after.toFixed(2)} mV, dip ${bestDip.toFixed(2)} dB, trace rows ${flat}`,
  );
  await ctx.close();
}

// ------------------------------------------------------------------ UI-10 (Ideal vs Realistic)
{
  const { ctx, page } = await freshPage();
  await bringUp(page);
  // Read at a strong antinode. (Carriage 0 sits on a standing-wave null, where the reading is ~0
  // in both profiles and "scatter" is only luck.) The meter is quantised to 1 mV, so eight reads
  // are taken to make the noise visible reliably.
  const parkAtAntinode = () =>
    page.evaluate(() => {
      const knob = document.querySelector('[data-control="carriage_mm"]');
      const meter = document.querySelector('[data-role="meter-value"]');
      const fire = (k) => knob.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      fire('Home');
      let best = -1;
      let at = 0;
      for (let i = 1; i <= 60; i++) {
        fire('PageUp');
        const v = parseFloat(meter.textContent);
        if (v > best) {
          best = v;
          at = i;
        }
      }
      fire('Home');
      for (let i = 0; i < at; i++) fire('PageUp');
    });
  const sample = async () => {
    const out = [];
    await parkAtAntinode();
    for (let i = 0; i < 8; i++) {
      // Re-reading the meter is a user action: nudge the carriage back and forth to the same spot.
      await press(page, 'carriage_mm', 'ArrowRight');
      await press(page, 'carriage_mm', 'ArrowLeft');
      await page.waitForTimeout(60);
      out.push(parseFloat(await page.textContent('[data-role="meter-value"]')));
    }
    return out;
  };
  // Switching profile replays the same actions under the other noise model, so the bench stays
  // powered: it must NOT be brought up again (that would push the repeller off its mode).
  await page.click('[data-action="profile-ideal"]');
  const ideal = await sample();
  await page.click('[data-action="profile-realistic"]');
  const real = await sample();
  const live = ideal.every((v) => v > 1); // a powered bench: a dead (all-zero) reading proves nothing
  const identical = live && ideal.every((v) => close(v, ideal[0], 1e-9));
  const scatters = new Set(real.map((v) => v.toFixed(3))).size > 1;
  const bounded = real.every((v) => Math.abs(v - real[0]) < Math.max(2, 0.2 * Math.abs(real[0] || 1)));
  record(
    'UI-10',
    'Ideal repeats exactly; Realistic scatters within noise limits',
    identical && scatters && bounded,
    `ideal [${ideal.map((v) => v.toFixed(3)).join(', ')}] realistic [${real.map((v) => v.toFixed(3)).join(', ')}]`,
  );
  await ctx.close();
}

// ------------------------------------------------------------- UI-11 (faults visible + explained)
{
  const { ctx, page } = await freshPage();
  await bringUp(page);
  const good = parseFloat(await page.textContent('[data-role="meter-value"]'));

  const firstFlange = await page.getAttribute('[data-role="flange"]', 'data-from');
  await page.click(`[data-role="flange"][data-from="${firstFlange}"]`); // unbolt
  await page.waitForTimeout(120);
  const loose = parseFloat(await page.textContent('[data-role="meter-value"]'));
  const looseMsg = (await page.textContent('[data-role="diagnostics"]')) ?? '';
  // An unbolted joint delivers no power; the realistic meter still shows its additive-noise floor
  // (about one 1 mV division), so "no signal" means at or near zero, not exactly zero.
  const looseOk = loose < 2 && /flange|bolt/i.test(looseMsg) && looseMsg.includes(firstFlange);
  await page.click(`[data-role="flange"][data-from="${firstFlange}"]`); // re-bolt
  await page.waitForTimeout(120);

  await page.click('[data-control="isolatorReversed"]');
  await page.waitForTimeout(150);
  const reversed = parseFloat(await page.textContent('[data-role="meter-value"]'));
  const revMsg = (await page.textContent('[data-role="diagnostics"]')) ?? '';
  const ratio = good > 0 ? reversed / good : 1;
  const revOk = ratio < 2e-3 && /isolator|revers|flip/i.test(revMsg);
  record(
    'UI-11',
    'Loose flange and reversed isolator are both visible and explained',
    looseOk && revOk,
    `good ${good.toFixed(2)} mV, loose ${loose} mV, reversed ${reversed.toFixed(4)} mV (ratio ${ratio.toExponential(1)})`,
  );
  await ctx.close();
}

// ------------------------------------------------------------------ UI-12 (accessibility basics)
{
  const { ctx, page } = await freshPage();
  await bringUp(page);
  const a11y = await page.evaluate(() => {
    const issues = [];
    const srgb = (c) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const lum = ([r, g, b]) => 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
    const parse = (s) => (s.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);
    const bgOf = (el) => {
      let e = el;
      while (e && e !== document.documentElement) {
        const c = getComputedStyle(e).backgroundColor;
        if (c && !/rgba\(0,\s*0,\s*0,\s*0\)|transparent/.test(c)) return parse(c);
        e = e.parentElement;
      }
      return [255, 255, 255];
    };
    // Contrast on every text node container that is actually visible.
    for (const el of document.querySelectorAll('body *')) {
      if (!el.textContent || !el.textContent.trim()) continue;
      if (el.children.length > 0) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.1) continue;
      const fg = parse(st.color);
      const bg = bgOf(el);
      if (fg.length < 3) continue;
      const l1 = lum(fg) + 0.05;
      const l2 = lum(bg) + 0.05;
      const ratio = Math.max(l1, l2) / Math.min(l1, l2);
      const size = parseFloat(st.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(st.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      if (ratio < need) issues.push(`contrast ${ratio.toFixed(2)}:1 (need ${need}) on "${el.textContent.trim().slice(0, 28)}"`);
    }
    // Names on interactive elements.
    for (const el of document.querySelectorAll('[role="slider"], [role="switch"], button, input, select')) {
      const name =
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent) ||
        el.textContent?.trim();
      if (!name) issues.push(`unnamed ${el.tagName.toLowerCase()}${el.getAttribute('data-action') ? '[' + el.getAttribute('data-action') + ']' : ''}`);
    }
    // Sliders must carry full value semantics.
    for (const el of document.querySelectorAll('[role="slider"]')) {
      for (const a of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'])
        if (!el.hasAttribute(a)) issues.push(`${el.getAttribute('data-control')} missing ${a}`);
    }
    const live = document.querySelector('[data-role="live"]');
    if (!live || live.getAttribute('aria-live') !== 'polite') issues.push('no polite live region');
    if (!document.querySelector('h1')) issues.push('no h1');
    if (!document.documentElement.getAttribute('lang')) issues.push('no lang attribute');
    return issues;
  });
  record('UI-12', 'Accessibility: contrast, names, slider semantics, live region', a11y.length === 0, a11y.slice(0, 4).join(' | '));
  await ctx.close();
}

// ----------------------------------------------------------------------------- UI-13 (viewports)
{
  const sizes = [
    { width: 360, height: 640 },
    { width: 768, height: 1024 },
    { width: 1280, height: 900 },
  ];
  const problems = [];
  for (const vp of sizes) {
    const { ctx, page, errors } = await freshPage(vp);
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const reachable = await page.evaluate(
      () => [...document.querySelectorAll('[data-control]')].filter((e) => e.offsetParent !== null).length,
    );
    const clipped = await page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll('[data-control], [data-action], canvas[data-role="cro"]')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > document.documentElement.clientWidth + 1 || r.left < -1)
          bad.push(el.getAttribute('data-control') || el.getAttribute('data-action') || 'cro');
      }
      return bad;
    });
    if (overflow > 1) problems.push(`${vp.width}px horizontal overflow ${overflow}px`);
    if (reachable !== 10) problems.push(`${vp.width}px only ${reachable}/10 controls visible`);
    if (clipped.length) problems.push(`${vp.width}px clipped: ${clipped.slice(0, 3).join(',')}`);
    if (errors.length) problems.push(`${vp.width}px errors: ${errors[0]}`);
    await ctx.close();
  }
  record('UI-13', 'No horizontal scroll, nothing clipped, all controls present at 360/768/1280', problems.length === 0, problems.slice(0, 3).join(' | '));
}

// ------------------------------------------------------------------------- UI-14 (reload + reset)
{
  const { ctx, page } = await freshPage();
  const seed1 = await page.textContent('[data-role="seed"]');
  await bringUp(page);
  const v1 = await page.textContent('[data-role="meter-value"]');
  await page.reload();
  await openExperiment(page, 'cutoff-frequency');
  const seed2 = await page.textContent('[data-role="seed"]');
  await bringUp(page);
  const v2 = await page.textContent('[data-role="meter-value"]');
  const sameBench = seed1 === seed2 && close(parseFloat(v1), parseFloat(v2), 1e-6);

  await page.click('[data-action="reset"]');
  await page.waitForTimeout(200);
  const stage = (await page.textContent('[data-role="stage"]')) ?? '';
  const rows = await page.evaluate(() => document.querySelectorAll('[data-role="observations"] tbody tr').length);
  const placed = await page.evaluate(() => document.querySelectorAll('.item[data-id]').length);
  // Controls return to their defaults: re-place the equipment and read the beam knob.
  await page.click('[data-action="bolt-all"]');
  await page.waitForSelector('[data-control="beamV"]');
  const beam = await sliderValue(page, 'beamV');
  record(
    'UI-14',
    'Same seed reproduces the bench; reset clears the log and returns to UNASSEMBLED',
    sameBench && stage.trim().startsWith('UNASSEMBLED') && rows === 0 && placed === 0 && beam === 0,
    `seed ${seed1} -> ${seed2}, reading ${v1} -> ${v2}, after reset stage "${stage.trim()}", ${placed} parts, ${rows} rows, beam ${beam} V`,
  );
  await ctx.close();
}

// -------------------------------------------------------------- UI-15 (teaching CRO display)
{
  const { ctx, page } = await freshPage({ width: 360, height: 640 });
  const face = page.locator('.scope-face');
  const gain = face.getByRole('slider', { name: 'CRO volts per division' });
  const time = face.getByRole('slider', { name: 'CRO time per division' });
  const integrated = await page.locator('.scope-instrument').evaluateAll((instruments) => {
    const instrument = instruments[0];
    const screen = instrument?.querySelector('.scope-face canvas[data-role="cro"]');
    return instruments.length === 1 && screen &&
      screen.getBoundingClientRect().width >= instrument.getBoundingClientRect().width * 0.9 &&
      [...document.querySelectorAll('select[data-role^="scope-"], input[data-role^="scope-"], button[data-action^="scope-"]')]
        .every((control) => instrument.contains(control));
  });
  let adjusts = false;
  if (integrated && await gain.count() === 1 && await time.count() === 1) {
    await gain.press('Home');
    await gain.press('ArrowRight');
    await time.press('End');
    adjusts = await page.locator('[data-role="scope-vdiv"]').inputValue() === '0.001' &&
      await page.locator('[data-role="scope-tdiv"]').inputValue() === '0.002' &&
      !await page.locator('[data-role="scope-auto-range"]').isChecked();
  }
  record('UI-15', 'CRO screen fills the instrument width and its integrated dials work at 360 px', integrated && adjusts);
  await ctx.close();
}

// --------------------------------------------------------------- UI-16 (experiment catalogue)
{
  const { ctx, page, errors, requests } = await freshCatalogue({ width: 360, height: 640 });
  const problems = [];
  const experiments = [
    { id: 'klystron-tuning', beam: 'beam', repeller: 'repeller', supply: 'power', detector: 'detector_mV', observation: 'cw-peak' },
    { id: 'waveguide-measurement', beam: 'beamV', repeller: 'repellerV', supply: 'supplyOn', modulation: 'amOn', detector: 'acAmplitude_V', observation: 'source' },
    { id: 'swr-reflection', beam: 'beamV', repeller: 'repellerV', supply: 'supplyOn', detector: 'detectorV_V', observation: 'source' },
    { id: 'smith-impedance', beam: 'beamV', repeller: 'repellerV', supply: 'supplyOn', detector: 'detectorV_V', observation: 'source' },
  ];
  // Keep a missing bench control from consuming Playwright's long default timeout for each case.
  page.setDefaultTimeout(5000);
  const catalogue = page.locator('.experiment-catalog');
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const back = async (panel, id) => {
    await panel.locator('[data-action="all-experiments"]').press('Enter');
    if (!await catalogue.isVisible() || await panel.isVisible()) problems.push(`${id} did not return to the list`);
    const focus = await page.evaluate(() => document.activeElement?.getAttribute('data-experiment'));
    if (focus !== id) problems.push(`${id} did not restore focus to its card`);
  };
  const enterValue = async (panel, id, value) => {
    const field = panel.locator(`input[type="number"][data-setting="${id}"]`);
    await field.fill(value);
    await field.press('Tab');
  };
  const bench = (panel, ready) => panel.locator(`[data-practical="bench-state"][data-ready="${ready}"]`);
  const readDetector = async (panel, key) => Number(await panel.locator(`[data-live-value="${key}"]`).textContent());
  const setSource = async (panel, { supply, modulation, beam, repeller }) => {
    if (supply) await panel.locator(`select[data-setting="${supply}"]`).selectOption('1');
    if (modulation) await panel.locator(`select[data-setting="${modulation}"]`).selectOption('1');
    await enterValue(panel, beam, '300');
    await enterValue(panel, repeller, '-205');
  };
  try {
    const ids = await catalogue.locator('[data-experiment]').evaluateAll((cards) => cards.map((card) => card.getAttribute('data-experiment')));
    const expected = [...experiments.map(({ id }) => id), 'cutoff-frequency'];
    if (!await catalogue.isVisible() || ids.join() !== expected.join() || await page.locator('[data-experiment-panel]:visible').count()) {
      problems.push('manual experiment list was not the initial view');
    }
    if (await overflow() > 1) problems.push('catalogue overflows at 360 px');

    const cutoff = await openExperiment(page, 'cutoff-frequency');
    await cutoff.locator('[data-action="bolt-all"]').press('Enter');
    await cutoff.locator('[data-control="beamV"]').press('PageUp');
    const beamBefore = await sliderValue(page, 'beamV');
    await back(cutoff, 'cutoff-frequency');

    for (const experiment of experiments) {
      const { id, beam, detector, observation } = experiment;
      const panel = await openExperiment(page, id);
      if (await catalogue.isVisible() || await page.locator('[data-experiment-panel]:visible').count() !== 1) {
        problems.push(`${id} did not open as its own panel`);
      }
      if (await page.evaluate(() => window.scrollY) !== 0) problems.push(`${id} opened below the top of the page`);
      if (await overflow() > 1) problems.push(`${id} overflows at 360 px`);
      const next = panel.locator('[data-practical="next"]');
      if (!await next.isDisabled()) problems.push(`${id} did not require an observation before continuing`);
      await bench(panel, false).waitFor();
      const beamField = panel.locator(`input[type="number"][data-setting="${beam}"]`);
      if (await beamField.isVisible() && await beamField.isEnabled()) await setSource(panel, experiment);
      if (await readDetector(panel, detector) > 0) problems.push(`${id} displayed detector voltage before wiring`);

      // Connect the first pair of devices by hand before using the reference assembly.
      await panel.locator('[data-setup-device="klystron"]').press('Enter');
      await panel.locator('[data-setup-device="isolator"]').press('Enter');
      const connections = panel.locator('details:has([data-practical="connections"])');
      await connections.locator('summary').press('Enter');
      await connections.locator('[data-output="0"]:enabled').press('Enter');
      await connections.locator('[data-input="0"]:enabled').press('Enter');
      const flange = connections.locator('[data-flange="0"]:enabled');
      const boltedFlange = flange.filter({ hasText: /^Loosen$/ });
      await flange.press('Enter');
      await boltedFlange.waitFor();
      if (!await bench(panel, false).isVisible()) problems.push(`${id} accepted a bench with only one joint bolted`);

      await panel.locator('[data-action="practical-assemble"]').press('Enter');
      await bench(panel, true).waitFor();
      if (await overflow() > 1) problems.push(`${id} assembled bench overflows at 360 px`);
      const beamDial = panel.locator(`[data-dial="${beam}"][role="slider"]`);
      const minimum = Number(await beamDial.getAttribute('aria-valuemin'));
      await beamDial.press('Home');
      await beamDial.press('ArrowRight');
      if (Number(await beamDial.getAttribute('aria-valuenow')) !== minimum + 1 || Number(await beamField.inputValue()) !== minimum + 1) {
        problems.push(`${id} rotary beam control did not move by 1 V and update its exact-value field`);
      }
      await setSource(panel, experiment);
      const powered = await readDetector(panel, detector);
      if (!(powered > 0)) problems.push(`${id} did not display detector voltage after tuning the assembled bench`);
      const scope = panel.locator('.scope-instrument');
      if (!await scope.locator('canvas[data-role="cro"]').isVisible()) problems.push(`${id} did not display the bench CRO`);
      const current = scope.locator('[data-role="supply-current"]');
      const supplyCurrent = Number.parseFloat(await current.textContent());
      if (!(supplyCurrent > 0)) problems.push(`${id} did not display live beam current beside the CRO`);
      const gain = scope.getByRole('slider', { name: 'CRO volts per division' });
      await gain.press('Home');
      await gain.press('ArrowRight');
      if (await scope.locator('[data-role="scope-vdiv"]').inputValue() !== '0.001') {
        problems.push(`${id} integrated CRO gain dial did not update the volts-per-division setting`);
      }

      await boltedFlange.press('Enter');
      await bench(panel, false).waitFor();
      if (await readDetector(panel, detector) > 0) problems.push(`${id} retained detector voltage with an unbolted joint`);
      if (Number.parseFloat(await current.textContent()) !== supplyCurrent) problems.push(`${id} changed beam current when an RF joint was loosened`);
      const recordSource = panel.locator(`[data-record="${observation}"]`);
      const observations = panel.locator('[data-practical="observations"]');
      if (await recordSource.isVisible() && await recordSource.isEnabled()) {
        await recordSource.press('Enter');
        await panel.locator('[data-practical="status"]').filter({ hasText: /connect|bolt|assemble/i }).waitFor();
      }
      if (await observations.isVisible() || await next.isEnabled()) problems.push(`${id} recorded a measurement with a loose joint`);

      await flange.press('Enter');
      await bench(panel, true).waitFor();
      const restored = await readDetector(panel, detector);
      if (!close(restored, powered, 0.01)) problems.push(`${id} did not restore its detector voltage after rebolting`);
      await recordSource.press('Enter');
      await observations.waitFor();
      await panel.locator('[data-practical="next"]:enabled').press('Enter');
      if (await panel.locator('[data-practical="steps"] [aria-current="step"]').getAttribute('data-step') !== '1') {
        problems.push(`${id} did not advance after recording`);
      }
      await back(panel, id);
    }

    await openExperiment(page, 'cutoff-frequency');
    if (beamBefore !== 10 || await sliderValue(page, 'beamV') !== beamBefore ||
      !(await cutoff.locator('[data-role="stage"]').textContent())?.trim().startsWith('ASSEMBLED')) {
      problems.push('cutoff bench lost its state while switching experiments');
    }
    if (errors.length) problems.push(errors[0]);
    if (requests.length) problems.push(`unexpected offline request to ${requests[0]}`);
  } catch (error) {
    problems.push(error instanceof Error ? error.message.split('\n')[0] : String(error));
  } finally {
    await ctx.close();
  }
  record('UI-16', 'Catalogue navigation, bench assembly, first measurements, and retained cutoff bench at 360 px', problems.length === 0, problems.join(' | '));
}

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} browser checks passed.`);
if (failed.length) {
  console.log('Failed: ' + failed.map((f) => f.id).join(', '));
  process.exit(1);
}
