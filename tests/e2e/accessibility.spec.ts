import AxeBuilder from '@axe-core/playwright';
import type { ExperimentId } from '@lab/contracts';
import { expect, test, type Page } from '@playwright/test';
import { cutoffFixture, labPath, saveActions, signIn, startRun, testEnv } from './live-fixture';

test('public, student and instructor pages have no serious or critical axe violations', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const { viewport } = testInfo.project.use;
  const options = {
    ...(baseURL === undefined ? {} : { baseURL }),
    ...(viewport === undefined ? {} : { viewport }),
  };
  const publicContext = await browser.newContext(options);
  const studentContext = await browser.newContext(options);
  const instructorContext = await browser.newContext(options);
  const violations: { path: string; rule: string; impact: string | null | undefined; targets: unknown[] }[] = [];

  async function audit(page: Page, path: string, ready: string | RegExp, bench = false) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: ready })).toBeVisible();
    if (bench) await expect(page.locator('canvas[data-role="cro"]')).toBeVisible();
    const result = await new AxeBuilder({ page }).analyze();
    violations.push(...result.violations
      .filter(({ impact }) => impact === 'serious' || impact === 'critical')
      .map(({ id, impact, nodes }) => ({ path, rule: id, impact, targets: nodes.map(({ target }) => target) })));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(1);
  }

  try {
    const guest = await publicContext.newPage();
    await audit(guest, '/', 'Microwave Engineering Virtual Lab');
    await audit(guest, '/login', 'Sign in');
    await audit(guest, '/register', 'Create your account');
    await audit(guest, '/page-that-does-not-exist', 'Page not found');
    await signIn(studentContext.request, 'student');
    const student = await studentContext.newPage();
    await audit(student, '/experiments', 'Experiments');
    await audit(student, '/runs', 'Run history');
    await audit(student, '/experiments/cutoff-frequency', 'WR-90 cutoff frequency');

    const saved = await cutoffFixture(studentContext.request);
    await audit(student, labPath('cutoff-frequency', saved.run.id), /slotted.line bench|cutoff frequency/i, true);
    await audit(student, `/reports/${saved.submission.id}`, 'WR-90 cutoff frequency report');

    const practicals: { id: ExperimentId; heading: RegExp }[] = [
      { id: 'klystron-tuning', heading: /reflex klystron/i },
      { id: 'waveguide-measurement', heading: /frequency and wavelength/i },
      { id: 'swr-reflection', heading: /standing.wave ratio/i },
      { id: 'smith-impedance', heading: /unknown impedance/i },
    ];
    for (const { id, heading } of practicals) {
      await audit(student, `/experiments/${id}`, heading);
      const run = await startRun(studentContext.request, id);
      await saveActions(studentContext.request, run, [{ type: 'control', id: 'bench:assemble', value: 1 }]);
      await audit(student, labPath(id, run.run.id), heading, true);
    }

    await signIn(instructorContext.request, 'instructor');
    const instructor = await instructorContext.newPage();
    const cohort = testEnv('LAB_E2E_COHORT_ID');
    await audit(instructor, `/instructor?cohortId=${cohort}`, 'Instructor dashboard');
    await audit(instructor, `/instructor/runs/${saved.run.id}/replay`, 'Run replay');
    if (violations.length) {
      await testInfo.attach('axe-violations.json', { body: JSON.stringify(violations, null, 2), contentType: 'application/json' });
    }
    expect(violations).toEqual([]);
  } finally {
    await Promise.all([publicContext.close(), studentContext.close(), instructorContext.close()]);
  }
});
