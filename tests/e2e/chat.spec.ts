import { expect, test, type Browser, type Page } from '@playwright/test';

async function visitor(browser: Browser, birthday = '1995-03-12'): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.locator('#ui-lang').selectOption('en');
  await page.locator('#birthday').fill(birthday);
  await page.locator('#agree').check();
  await page.getByRole('button', { name: 'Start video chat' }).click();
  return page;
}

/** True once real decoded frames from the other browser are playing. */
const receivingVideo = (page: Page) =>
  expect
    .poll(() =>
      page
        .locator('#remote')
        .evaluate((v: HTMLVideoElement) => v.videoWidth > 0 && v.currentTime > 0.3),
    )
    .toBe(true);

test('two strangers see each other, chat, and move on', async ({ browser }) => {
  const a = await visitor(browser);
  await expect(a.getByRole('status')).toHaveText('Looking for someone…');
  const b = await visitor(browser);
  await receivingVideo(a);
  await receivingVideo(b);

  await expect(a.locator('#remote')).toHaveClass(/covered/);
  await a.getByRole('button', { name: 'Tap to show video' }).click();
  await expect(a.locator('#remote')).not.toHaveClass(/covered/);

  await a.getByPlaceholder('Write a message').fill('Bonzour <b>twa</b>');
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(b.locator('#log .them')).toHaveText('Bonzour <b>twa</b>');

  const c = await visitor(browser);
  await b.getByRole('button', { name: 'Next' }).click();
  await receivingVideo(c);
  await a.getByRole('button', { name: 'Stop' }).click();
  await expect(a.locator('#lobby')).toBeVisible();
  for (const p of [a, b, c]) await p.context().close();
});

test('people under 18 are turned away and cannot retry with another date', async ({ browser }) => {
  const page = await visitor(browser, `${new Date().getFullYear() - 15}-01-01`);
  await expect(page.getByRole('alert')).toContainText('18 or over');
  await page.locator('#birthday').fill('1990-01-01');
  await page.getByRole('button', { name: 'Start video chat' }).click();
  await expect(page.getByRole('alert')).toContainText('18 or over');
  await expect(page.locator('#room')).toBeHidden();
  await page.context().close();
});

// Last: the ban also covers this machine's address for an hour.
test('a report ends the chat and a ban locks the person out', async ({ browser }) => {
  const a = await visitor(browser);
  const b = await visitor(browser);
  await receivingVideo(a);
  await a.getByRole('button', { name: 'Report', exact: true }).click();
  await a.getByLabel('Harassment or threats').check();
  await a.getByRole('button', { name: 'Report and block' }).click();
  await expect(b.getByRole('alert')).toContainText('cannot use MoriTV until');
  await expect(b.locator('#lobby')).toBeVisible();
  for (const p of [a, b]) await p.context().close();
});
