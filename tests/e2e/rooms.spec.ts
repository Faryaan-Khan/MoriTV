import { expect, test, type Browser, type Page } from '@playwright/test';
import { ROOMS_PORT } from '../../playwright.config.ts';
import { brightness, withThreeCameras } from './cameras.ts';

test.use({ baseURL: `http://localhost:${ROOMS_PORT}` });

async function visitor(
  browser: Browser,
  mode: string,
  button: string,
  prepare?: (page: Page) => Promise<void>,
): Promise<Page> {
  const page = await browser.newPage();
  await prepare?.(page);
  await page.goto('/');
  await page.locator('#ui-lang').selectOption('en');
  await page.getByRole('radio', { name: mode }).check();
  await page.locator('#birthday').fill('1995-03-12');
  await page.locator('#agree').check();
  await page.getByRole('button', { name: button }).click();
  return page;
}
const inGroup = (browser: Browser) => visitor(browser, 'Join a group', 'Join a group');
const atLives = (browser: Browser, prepare?: (page: Page) => Promise<void>) =>
  visitor(browser, 'Watch or go live', 'See who is live', prepare);

/** Other people's videos that are really playing, not blurred, and not muted. */
const playing = (page: Page) =>
  page
    .locator('#tiles video:not(.mine)')
    .evaluateAll(
      (videos: HTMLVideoElement[]) =>
        videos.filter(
          (v) =>
            v.videoWidth > 0 && v.currentTime > 0.3 && !v.classList.contains('covered') && !v.muted,
        ).length,
    );
const plays = (page: Page, count: number) =>
  expect.poll(() => playing(page), { timeout: 30_000 }).toBe(count);

const others = (page: Page) => page.locator('#tiles .screen:has(.tile-report)');
const ownName = async (page: Page) =>
  (await page.locator('#tiles .screen:has(.mine) .tag span').textContent())!.replace(' (You)', '');

test('three people meet in a group room, and a block hides two of them from each other', async ({
  browser,
}) => {
  const a = await inGroup(browser);
  await expect(a.locator('#space-status')).toContainText('first one here');
  const b = await inGroup(browser);
  const c = await inGroup(browser);
  for (const p of [a, b, c]) await plays(p, 2);

  await a.getByRole('textbox', { name: 'Write a message' }).fill('Bonzour <b>tou dimounn</b>');
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(c.locator('#space-log .them')).toContainText('Bonzour <b>tou dimounn</b>');

  const bName = await ownName(b);
  await others(a).filter({ hasText: bName }).getByRole('button', { name: 'Report' }).click();
  await a.getByRole('button', { name: 'Just block' }).click();
  await expect(others(a)).toHaveCount(1);
  await expect(others(b)).toHaveCount(1);
  await plays(c, 2);

  await c.getByRole('button', { name: 'Leave' }).click();
  await expect(c.locator('#lobby')).toBeVisible();
  await expect(others(a)).toHaveCount(0);

  // Someone who has left can still say who bothered them.
  const aName = await ownName(a);
  await c.getByText('Report someone you met here').first().click();
  await expect(c.locator('#lobby .past button')).toHaveCount(2);
  await c.locator('#lobby .past').getByRole('button', { name: aName }).click();
  await c.getByRole('button', { name: 'Just block' }).click();
  await expect(c.locator('#lobby-note')).toContainText('you will not meet this person again');
  await expect(c.locator('#lobby .past button')).toHaveCount(1);
  for (const p of [a, b, c]) await p.close();
});

test('one person goes live, others watch, chat, and can be removed', async ({ browser }) => {
  const viewer = await atLives(browser);
  await expect(viewer.locator('#lives-status')).toContainText('Nobody is live');

  const host = await atLives(browser, withThreeCameras);
  await host.getByLabel('What is it about?').fill('Sega at sunset');
  await host.getByRole('button', { name: 'Go live' }).click();
  await expect(host.locator('#space-title')).toContainText('Sega at sunset');

  await viewer.getByRole('button', { name: 'Sega at sunset' }).click();
  await plays(viewer, 1);
  await expect(viewer.locator('.mine')).toHaveCount(0);
  await expect(host.locator('#space-title')).toContainText('1 watching');

  // The host changes to a camera that shows nothing, and back.
  const light = () => brightness(viewer.locator('#tiles video'));
  expect(await light()).toBeGreaterThan(60);
  await host.getByRole('button', { name: 'Switch camera' }).click();
  await expect(host.locator('#tiles')).toContainText('This camera shows only black');
  await expect.poll(light, { timeout: 15_000 }).toBeLessThan(40);
  await host.getByRole('button', { name: 'Switch camera' }).click();
  await expect.poll(light, { timeout: 15_000 }).toBeGreaterThan(60);

  await viewer.getByRole('textbox', { name: 'Write a message' }).fill('Zoli!');
  await viewer.getByRole('button', { name: 'Send' }).click();
  await host.locator('#space-log .who').click();
  await host.getByRole('button', { name: 'Just block' }).click();
  await expect(viewer.locator('#lives-error')).toContainText('removed you');
  await expect(viewer.locator('#lives-status')).toContainText('Nobody is live');
  for (const p of [viewer, host]) await p.close();
});

// Last: the ban also covers this machine's address for an hour.
test('a report takes a broadcaster off the air', async ({ browser }) => {
  const host = await atLives(browser);
  await host.getByLabel('What is it about?').fill('Trouble');
  await host.getByRole('button', { name: 'Go live' }).click();
  const viewer = await atLives(browser);
  await viewer.getByRole('button', { name: 'Trouble' }).click();
  await plays(viewer, 1);
  await viewer.getByRole('button', { name: 'Report', exact: true }).click();
  await viewer.getByLabel('Nudity or sexual content').check();
  await viewer.getByRole('button', { name: 'Report and block' }).click();
  await expect(host.locator('#join-error')).toContainText('cannot use MoriTV until');
  await expect(viewer.locator('#lives')).toBeVisible();
  for (const p of [viewer, host]) await p.close();
});
