import { readFile } from 'node:fs/promises';
import { replayState, type RunDetails, type RunEventPage } from '@lab/contracts';
import { expect, test, type Locator, type Page } from '@playwright/test';

const experimentPath = '/experiments/cutoff-frequency';
const reportHeading = 'WR-90 cutoff frequency report';

async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let i = 0; i < 120; i++) {
    if (await target.evaluate((element) => element === element.ownerDocument.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Could not reach ${target.toString()} in the keyboard tab order`);
}

async function activate(page: Page, target: Locator, key = 'Enter'): Promise<void> {
  await expect(target).toBeEnabled();
  await tabTo(page, target);
  await page.keyboard.press(key);
}

async function enterText(page: Page, target: Locator, value: string): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(value);
  await page.keyboard.press('Tab');
}

async function signIn(page: Page): Promise<void> {
  const email = process.env.LAB_E2E_STUDENT_EMAIL;
  const password = process.env.LAB_E2E_PASSWORD;
  if (!email || !password) throw new Error('The Playwright setup must provision a student account');

  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await enterText(page, page.getByLabel('Email'), email);
  await enterText(page, page.getByLabel('Password'), password);
  await activate(page, page.getByRole('button', { name: 'Sign in' }));
}

async function readRun(page: Page, runId: string): Promise<RunDetails> {
  const response = await page.request.get(`/api/v1/runs/${runId}`);
  await expect(response).toBeOK();
  return response.json() as Promise<RunDetails>;
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
}

test('a student completes WR-90 with the keyboard and can reopen the saved report', async ({ page }) => {
  test.setTimeout(90_000);

  await page.goto(experimentPath);
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(experimentPath);
  await signIn(page);
  await expect(page).toHaveURL(experimentPath);

  await activate(page, page.getByLabel('Simulation profile'), 'Home');
  await expect(page.getByLabel('Simulation profile')).toHaveValue('ideal');
  await activate(page, page.getByRole('button', { name: 'Start new run' }));
  await expect(page).toHaveURL(/\/experiments\/cutoff-frequency\/lab\/[0-9a-f-]+$/);
  const runPath = new URL(page.url()).pathname;
  const runId = runPath.split('/').at(-1);
  if (!runId) throw new Error('The new run URL is missing its identifier');

  const syncStatus = page.locator('[data-sync-status]');
  const stage = page.locator('[data-role="stage"]');
  await expect(stage).toHaveText('unassembled');
  await expectNoHorizontalScroll(page);
  await activate(page, page.getByRole('button', { name: 'Quick assemble (demo)' }));
  await expect(page.getByText('Bench assembled and bolted.')).toBeVisible();

  const beam = page.getByRole('slider', { name: 'Beam voltage', exact: true });
  await activate(page, beam, 'End');
  await expect(beam).toHaveAttribute('aria-valuenow', '300');
  await enterText(page, page.getByRole('spinbutton', { name: 'Repeller voltage exact value' }), '-205');
  await activate(page, page.getByRole('switch', { name: '1 kHz square-wave AM' }), 'Space');
  await expect(stage).toHaveText('source oscillating');
  await expect(syncStatus).toHaveAttribute('data-sync-status', 'ready');

  // Calibrate this run's generated seed by replaying its committed events. The browser records every observation.
  const setup = await readRun(page, runId);
  expect(setup.run.profile).toBe('ideal');
  const eventResponse = await page.request.get(`/api/v1/runs/${runId}/events`, {
    params: { snapshotSeq: setup.snapshotSeq, limit: 100 },
  });
  await expect(eventResponse).toBeOK();
  const eventPage = await eventResponse.json() as RunEventPage;
  const replay = replayState(setup.configSnapshot, setup.run.seed, eventPage.items);
  if (replay.kind !== 'cutoff') throw new Error('Expected a WR-90 session');
  const { session } = replay;
  const truth = session.truth(session.now);
  const drum = session.models.wavemeter.drumForFreq_mm(truth.f_Hz, 0);
  const minima = truth.minimaRuler_mm.filter((position) => position > 5 && position < 140).slice(0, 2);
  expect(minima).toHaveLength(2);

  await enterText(page, page.getByRole('spinbutton', { name: 'Frequency meter drum exact value' }), drum.toFixed(2));
  await activate(page, page.getByRole('button', { name: 'Record frequency' }));
  await activate(page, page.getByRole('button', { name: 'Detune to zero' }));
  for (const position of minima) {
    await enterText(page, page.getByRole('spinbutton', { name: 'Probe carriage exact value' }), position.toFixed(2));
    await activate(page, page.getByRole('button', { name: 'Record minimum' }));
  }
  await expect(page.locator('[data-type="frequency"]')).toHaveCount(1);
  await expect(page.locator('[data-type="reading"]')).toHaveCount(2);
  await expect(syncStatus).toHaveAttribute('data-sync-status', 'ready');
  await page.reload();
  await expect(stage).toHaveText('minima located');
  await expect(page.locator('[data-type="frequency"]')).toHaveCount(1);
  await expect(page.locator('[data-type="reading"]')).toHaveCount(2);

  const { view } = await readRun(page, runId);
  if (!('freq' in view)) throw new Error('The saved WR-90 observations are missing');
  const [frequency] = view.freq;
  const [first, second] = view.readings;
  if (!frequency || !first || !second) throw new Error('Expected a measured frequency and two minima');
  const lambdaG_m = 2 * Math.abs(first.x_mm - second.x_mm) / 1000;
  const cutoff = session.models.wg.cutoffFromMeasurement(frequency.f_user_Hz, lambdaG_m);
  if (!cutoff) throw new Error('The recorded observations do not have a physical cutoff solution');
  await enterText(page, page.getByRole('spinbutton', { name: 'Operating frequency f (GHz)' }),
    (frequency.f_user_Hz / 1e9).toFixed(4));
  await enterText(page, page.getByRole('spinbutton', { name: 'Guide wavelength λg (mm)' }), (lambdaG_m * 1000).toFixed(3));
  await enterText(page, page.getByRole('spinbutton', { name: 'Cutoff frequency f₍c₎ (GHz)' }), (cutoff.fc_Hz / 1e9).toFixed(4));
  await activate(page, page.getByRole('button', { name: 'Submit', exact: true }));
  await expect(page.locator('[data-role="verdict"]')).toContainText(/gold|pass/i);
  await activate(page, page.getByRole('link', { name: 'Open report' }));
  await expect(page.getByRole('heading', { name: reportHeading })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Modeled standing wave' })).toBeVisible();
  await expectNoHorizontalScroll(page);
  const reportPath = new URL(page.url()).pathname;

  const downloadReady = page.waitForEvent('download');
  await activate(page, page.getByRole('link', { name: 'Download CSV' }));
  const download = await downloadReady;
  expect(download.suggestedFilename()).toBe(`cutoff-frequency-${runId}.csv`);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('"# experiment","cutoff-frequency"');
  expect(csv).toContain('\ntable,');
  expect(csv.match(/^frequency,/gm)).toHaveLength(1);
  expect(csv.match(/^minimum,/gm)).toHaveLength(2);

  await activate(page, page.getByRole('link', { name: 'Run history', exact: true }));
  await expect(page.getByRole('heading', { name: 'Run history' })).toBeVisible();
  const savedRun = page.getByRole('article').filter({ has: page.locator(`a[href="${runPath}"]`) });
  await expect(savedRun.getByRole('link', { name: 'View report' })).toHaveAttribute('href', reportPath);

  await activate(page, page.getByRole('button', { name: 'Sign out' }));
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto(reportPath);
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('returnTo')).toBe(reportPath);
  await signIn(page);
  await expect(page).toHaveURL(reportPath);
  await page.reload();
  await expect(page.getByRole('heading', { name: reportHeading })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Modeled standing wave' })).toBeVisible();

  await page.goto('/instructor');
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
  expect((await page.request.get('/api/v1/instructor/cohorts')).status()).toBe(403);
});
