/** Complete NV9004 workflows against the offline bundle or a local hosted compatibility build. */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { openExperiment } from './browser-experiment.mjs';

const bundle = resolve('dist/simulation/index.html');
const hosted = process.env.LAB_CHECK_URL ? new URL(process.env.LAB_CHECK_URL) : undefined;
if (!hosted) assert.ok(existsSync(bundle), 'Run npm run build:offline before the practical browser checks.');

// These independent fixtures agree with the engine tests for the same seeded instrument settings.
const practicals = [
  {
    id: 'klystron-tuning', seed: 1301054341,
    stages: [
      [['cw-peak', { power: 1, mode: 0, beam: 300, repeller: -205 }]],
      [['cw-frequency', { drum: 6.17 }]],
      [['more-negative-edge', { repeller: -214, drum: 6.05 }], ['less-negative-edge', { repeller: -196, drum: 6.29 }]],
      [['am-trace', { drum: 0, repeller: -205, mode: 1, amAmplitude: 55, amFrequency: 1000 }, '1.00 kHz']],
      [['fm-sweep', { mode: 2, fmAmplitude: 60, fmFrequency: 125 }, '0.13 kHz']],
    ],
    answers: { tuningRange_MHz: 27.291096, sensitivity_MHz_per_V: 1.516172 },
    expected: ['27.29 MHz', '1.516 MHz/V'],
  },
  {
    id: 'waveguide-measurement', seed: 42,
    stages: [
      [['source', { supplyOn: 1, beamV: 300, repellerV: -205, amOn: 1 }, '1.00 kHz']],
      [['frequency', { carriage_mm: 102.48, wavemeterDrum_mm: 11.64 }]],
      [['first-minimum', { wavemeterDrum_mm: 0, carriage_mm: 113.32 }], ['second-minimum', { carriage_mm: 91.65 }]],
    ],
    answers: { lambdaG_m: 43.34, lambda0_m: 31.45375, frequencyCalculated_Hz: 9.531215460 },
    expected: ['43.34 mm', '9.5312 GHz', '0.05 %'],
  },
  {
    id: 'swr-reflection', seed: 24,
    stages: [
      [['source', { supplyOn: 1, beamV: 300, repellerV: -205 }, '1.00 kHz']],
      [['frequency', { wavemeterDrum_mm: 11.58 }], ['detuned', { wavemeterDrum_mm: 0 }]],
      [['low-max', { tunerDepth_mm: 1, carriage_mm: 76.13 }], ['low-min', { meterScale: 1, carriage_mm: 65.27 }]],
      [['medium-max', { tunerDepth_mm: 1.8, carriage_mm: 76.83 }], ['medium-min', { carriage_mm: 65.97 }]],
      [['high-min', { tunerDepth_mm: 8, carriage_mm: 68.32 }], ['adjacent-min', { carriage_mm: 90.04 }]],
      [['double-left', { scanWindow: 1, carriage_mm: 68.05 }], ['double-right', { carriage_mm: 68.6 }]],
    ],
    answers: { lowSwr: 1.806, lowReflection: 0.287, doubleSwr: 25.14 },
    expected: ['1.81', '2.81', '43.44 mm', '0.55 mm'],
  },
  {
    id: 'smith-impedance', seed: 24,
    stages: [
      [['source', { supplyOn: 1, beamV: 300, repellerV: -205 }, '1.00 kHz']],
      [['frequency', { wavemeterDrum_mm: 11.58 }], ['detuned', { wavemeterDrum_mm: 0 }]],
      [['load-max', { tunerDepth_mm: 3.4, carriage_mm: 99.59 }], ['load-min', { meterScale: 1, carriage_mm: 88.73 }]],
      [['short-min-a', { terminationMode: 1, carriage_mm: 91.41 }], ['short-min-b', { carriage_mm: 113.13 }]],
    ],
    answers: { swr: 5.995, lambdaG_mm: 43.44, shift_mm: 2.68, normalizedResistance: 0.1937, normalizedReactance: -0.3951 },
    expected: ['43.440 mm', '2.680 mm', '0.1937', '-0.3951', '-205.32 Ω'],
  },
];

async function setControls(panel, settings) {
  for (const [id, value] of Object.entries(settings)) {
    const field = panel.locator(`[data-practical="stage"] [data-setting="${id}"]`);
    if (await field.evaluate((element) => element instanceof HTMLSelectElement)) {
      await field.selectOption(String(value));
    } else {
      await field.fill(String(value));
      await field.press('Tab');
    }
  }
}

async function waitForText(locator, needle) {
  await locator.filter({ hasText: needle }).waitFor({ state: 'visible' });
}

async function enterAnswers(panel, answers) {
  for (const [key, value] of Object.entries(answers)) {
    const field = panel.locator(`[data-answer="${key}"]`);
    await field.fill(String(value));
    await field.press('Tab');
  }
  await panel.locator('[data-practical="verify"]:enabled').press('Enter');
}

async function runPractical(browser, experiment, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
  const external = [];
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (/^(file|data|blob):/.test(url) || (hosted && new URL(url).origin === hosted.origin)) return route.continue();
    external.push(url);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const status = (panel) => panel.locator('[data-practical="status"]');
  try {
    const target = new URL(hosted ?? pathToFileURL(bundle));
    target.searchParams.set('seed', String(experiment.seed));
    await page.goto(target.href);
    const panel = await openExperiment(page, experiment.id);
    await panel.locator('[data-role="cro"]').waitFor();
    assert.equal(await panel.locator('[data-practical="next"]').isDisabled(), true, 'Proceed only after recording the first observation');

    await panel.locator(`[data-record="${experiment.stages[0][0][0]}"]`).press('Enter');
    await waitForText(status(panel), /connect and bolt/i);
    await panel.locator('[data-action="practical-assemble"]').press('Enter');
    await panel.locator('[data-practical="bench-state"][data-ready="true"]').waitFor();

    let observationCount = 0;
    for (const stage of experiment.stages) {
      for (const [capture, settings, scopeRate] of stage) {
        await setControls(panel, settings);
        if (scopeRate) await waitForText(panel.locator('[data-role="scope-measure"]'), scopeRate);
        const record = panel.locator(`[data-record="${capture}"]`);
        await record.press('Enter');
        await waitForText(record, /^Update /);
        observationCount++;
      }
      const next = panel.locator('[data-practical="next"]:enabled');
      if (await panel.locator('[data-practical="next"]').count()) await next.press('Enter');
    }
    assert.equal(await panel.locator('[data-practical="records"] > div').count(), observationCount);

    const checks = panel.locator('[data-practical="checks"]');
    const [firstAnswer] = Object.keys(experiment.answers);
    await enterAnswers(panel, { ...experiment.answers, [firstAnswer]: 999 });
    await checks.locator('[data-passed="false"]').waitFor();
    await enterAnswers(panel, experiment.answers);
    await page.waitForFunction((count) =>
      document.querySelectorAll('[data-practical="checks"] [data-passed="true"]').length === count,
    Object.keys(experiment.answers).length);

    const results = await panel.locator('[data-practical="results"]').innerText();
    for (const expected of experiment.expected) assert.ok(results.includes(expected), `Expected ${expected} in ${results}`);
    const download = page.waitForEvent('download');
    await panel.locator('[data-practical="download"]').press('Enter');
    const file = await download;
    assert.equal(file.suggestedFilename(), `${experiment.id}.csv`);
    assert.equal(await file.failure(), null);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `Content overflows the ${width}px viewport by ${overflow}px`);
    assert.deepEqual(errors, [], 'The practical raised an uncaught browser error');
    assert.deepEqual(external, [], 'The practical requested an external resource');
    if (process.argv.includes('--screenshots')) {
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.querySelector('.palette-panel')?.scrollTo(0, 0);
      });
      await page.screenshot({ path: resolve('dist', `${experiment.id}-${width}.png`), fullPage: true });
    }
    if (hosted) {
      await page.reload();
      const reopened = await openExperiment(page, experiment.id);
      await reopened.locator('[data-practical="checks"] [data-passed="true"]').first().waitFor();
      assert.equal(await reopened.locator('[data-practical="records"] > div').count(), observationCount);
      assert.equal(await reopened.locator('[data-practical="results"]').innerText(), results);
    }
  } catch (error) {
    throw new Error(`${experiment.id} at ${width}px: ${error.message}`, { cause: error });
  } finally {
    await context.close();
  }
}

const channel = process.env.PLAYWRIGHT_CHANNEL;
const browser = await chromium.launch({ ...(channel ? { channel } : {}) });
try {
  for (const experiment of practicals) {
    for (const width of [360, 1280]) {
      await runPractical(browser, experiment, width);
      console.log(`PASS ${experiment.id} at ${width}px`);
    }
  }
} finally {
  await browser.close();
}
