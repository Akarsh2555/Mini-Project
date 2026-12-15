export async function openExperiment(page, id) {
  await page.locator(`[data-experiment="${id}"]`).press('Enter', { timeout: 15000 });
  const panel = page.locator(`[data-experiment-panel="${id}"]`);
  await panel.locator('h1').waitFor({ timeout: 15000 });
  return panel;
}
