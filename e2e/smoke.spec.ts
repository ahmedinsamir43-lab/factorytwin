import { expect, test } from '@playwright/test';

/**
 * Smoke-Test (US-505): Demo laden, Simulation bis zum Laufende rechnen, Ausbringung > 0.
 * Die geführte Einführung wird über den Speicher als gesehen markiert, damit sie nicht verdeckt.
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('factorytwin.tourSeen', '1');
  });
});

test('Demo laden, Lauf starten, Ausbringung größer null', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'FactoryTwin' })).toBeVisible();
  await page.getByRole('button', { name: 'Demo laden' }).click();

  await page.getByRole('button', { name: /Simulation starten/ }).click();
  await page.getByRole('button', { name: /Bis Laufende/ }).click();

  const output = page
    .locator('.kpis .kpi')
    .filter({ hasText: 'Ausbringung' })
    .locator('dd')
    .first();
  await expect(async () => {
    const text = (await output.textContent()) ?? '';
    const value = Number(
      text
        .replace(/[^\d,.-]/g, '')
        .replace(/\./g, '')
        .replace(',', '.'),
    );
    expect(value).toBeGreaterThan(0);
  }).toPass({ timeout: 90_000 });

  expect(errors).toEqual([]);
});

test('Auswertung öffnet sich ohne Fehler', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.getByRole('tab', { name: 'Auswertung' }).click();
  await expect(page.locator('#panel-analysis')).toBeVisible();
  expect(errors).toEqual([]);
});
