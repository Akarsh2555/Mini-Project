import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('registers from Home and signs back in after signing out', async ({ page }) => {
  const email = `registration-${randomUUID()}@example.test`;
  const password = randomUUID();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Microwave Engineering Virtual Lab' })).toBeVisible();
  await page.getByRole('link', { name: 'Explore experiments' }).click();
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fexperiments$/);

  const tabs = page.getByRole('navigation', { name: 'Account options' });
  await tabs.getByRole('link', { name: 'Register' }).click();
  await expect(tabs.getByRole('link', { name: 'Register' })).toHaveAttribute('aria-current', 'page');
  await page.getByLabel('Name (optional)').fill('Registration Test');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/experiments');
  await expect(page.getByRole('heading', { name: 'Experiments' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('incorrect-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Email or password is incorrect.');

  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL('/experiments');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Experiments' })).toBeVisible();
});
