import { test } from '@playwright/test';

/**
 * Aufnahme des Demo-GIFs (US-503) entlang des Demo-Drehbuchs in `docs/backlog.md`, verkürzt auf
 * unter 30 s. Läuft nur auf Anforderung:
 *
 *   RECORD_DEMO=1 npx playwright test demo-recording
 *   ffmpeg -ss 1.2 -i test-results/<Ordner>/video.webm -vf "fps=7,scale=960:-1:flags=lanczos,
 *     split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:
 *     bayer_scale=4:diff_mode=rectangle" docs/img/demo.gif
 */
test.skip(!process.env.RECORD_DEMO, 'nur auf Anforderung (RECORD_DEMO=1)');
test.use({
  viewport: { width: 1280, height: 760 },
  video: { mode: 'on', size: { width: 1280, height: 760 } },
});

test('Demo-Drehbuch aufnehmen', async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('factorytwin.tourSeen', '1');
  });
  page.on('dialog', (d) => void d.accept());
  await page.goto('/');
  // 1 Layout der Cockpit-Vormontage
  await page.waitForTimeout(2500);
  // 2 Lauf im Zeitraffer, Stillstand durch Fehlteil
  await page.getByRole('button', { name: /Simulation starten/ }).click();
  await page.waitForTimeout(6500);
  await page.getByRole('button', { name: /Bis Laufende/ }).click();
  await page.locator('.traffic-panel').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  // 3 Verkehrsauswertung: Durchfahrten und Spaghetti-Diagramm
  await page.locator('.traffic-panel input[value="passes"]').check();
  await page.waitForTimeout(3000);
  await page.locator('.traffic-panel input[value="spaghetti"]').check();
  await page.waitForTimeout(3000);
  await page.locator('.traffic-panel input[value="off"]').check();
  // 4 Auswertung des Laufs
  await page.getByRole('tab', { name: 'Auswertung' }).click();
  await page.waitForTimeout(1200);
  await page.mouse.move(640, 500);
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(3500);
  // 5 Mission „Fehlteile am Airbag beseitigen“
  await page.getByRole('tab', { name: 'Layout' }).click();
  await page.locator('.mission-list > summary').click();
  await page.waitForTimeout(2500);
  await page.locator('.mission-list button').first().click();
  await page.waitForTimeout(3000);
});
