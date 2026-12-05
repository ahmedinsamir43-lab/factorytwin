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

test('Lieferabruf (US-405) einlesen, übernehmen und rechnen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/');
  await page.getByRole('button', { name: 'Demo laden' }).click();
  await page.getByRole('button', { name: 'Lieferabruf einlesen …' }).click();
  const dialog = page.getByRole('dialog', { name: /Lieferabruf einlesen/ });
  await dialog.getByLabel('Datei').setInputFiles({
    name: 'abruf.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      '511;LAB-1;LIEF-4711;2026-12-07\n512;81-3001;DOCK-1\n513;2026-12-07;480;2026-12-08 14:00;120\n519\n',
    ),
  });
  await expect(dialog.getByLabel('Bezugsdatum: Montag der Simulationswoche 1')).toHaveValue(
    '2026-12-07',
  );
  await expect(
    dialog.getByText(/Abruf LAB-1 von Lieferant LIEF-4711: Sachnummern 1 von 1 abbildbar, 100 LE/),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Lieferabruf übernehmen' }).click();
  await expect(dialog.getByRole('status')).toContainText('Übernommen');
  await expect(
    dialog.getByText(/Aktiver Lieferabruf: LAB-1 · LIEF-4711 · vom 07\.12\.2026/),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await expect(page.getByRole('button', { name: /Lieferabruf einlesen …\s*aktiv/ })).toBeVisible();

  await page.getByRole('button', { name: /Simulation starten/ }).click();
  await page.getByRole('button', { name: /Bis Laufende/ }).click();
  await expect(page.getByText('Laufende erreicht').first()).toBeVisible({
    timeout: 90_000,
  });
  await expect(
    page.getByText(/Mit Lieferabruf LAB-1 · LIEF-4711 · vom 07\.12\.2026/),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
