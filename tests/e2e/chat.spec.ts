import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

async function visitor(from: Browser | BrowserContext, birthday = '1995-03-12'): Promise<Page> {
  const page = await from.newPage();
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

  // The real model looks at the real video and clears it.
  await expect(a.locator('#remote')).not.toHaveClass(/covered/, { timeout: 20_000 });

  await a.getByRole('textbox', { name: 'Write a message' }).fill('Bonzour <b>twa</b>');
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(b.locator('#log .them')).toHaveText('Bonzour <b>twa</b>');

  const c = await visitor(browser);
  await b.getByRole('button', { name: 'Next' }).click();
  await receivingVideo(c);
  await a.getByRole('button', { name: 'Stop' }).click();
  await expect(a.locator('#lobby')).toBeVisible();
  await expect(a.getByRole('button', { name: 'Report the last person' })).toBeVisible();
  for (const p of [a, b, c]) await p.context().close();
});

test('strangers stay blurred until tapped when the video check cannot load', async ({
  browser,
}) => {
  const context = await browser.newContext();
  await context.route(/guard\.worker/, (route) => route.abort());
  const a = await visitor(context);
  const b = await visitor(browser);
  await receivingVideo(a);
  await a.waitForTimeout(2_000);
  await expect(a.locator('#remote')).toHaveClass(/covered/);
  await expect(a.locator('#remote')).toHaveJSProperty('muted', true);
  await a.getByRole('button', { name: 'Tap to show video' }).click();
  await expect(a.locator('#remote')).not.toHaveClass(/covered/);
  await expect(a.locator('#remote')).toHaveJSProperty('muted', false);
  for (const p of [a, b]) await p.context().close();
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
test('a report reaches the person it is about, even after a lost connection', async ({
  browser,
}) => {
  const context = await browser.newContext();
  let dropConnection = () => {};
  await context.routeWebSocket('**/ws', (ws) => {
    ws.connectToServer();
    dropConnection = () => void ws.close();
  });
  const a = await visitor(context);
  const b = await visitor(browser);
  await receivingVideo(a);

  // The offender leaves. Someone passes by without ever connecting, then another person stays.
  await b.getByRole('button', { name: 'Stop' }).click();
  const passerBy = await browser.newContext();
  await passerBy.addInitScript(() => {
    RTCPeerConnection.prototype.setRemoteDescription = () => new Promise(() => undefined);
  });
  const d = await visitor(passerBy);
  await expect(a.getByRole('status')).toHaveText('Found someone. Connecting…');
  await d.getByRole('button', { name: 'Stop' }).click();
  const c = await visitor(browser);
  await receivingVideo(c);

  await a.getByRole('button', { name: 'Report', exact: true }).click();
  await a.getByLabel('Harassment or threats').check();
  await a.getByRole('button', { name: 'Report and block' }).click();
  await expect(a.locator('#report-dialog')).toBeVisible(); // It asks who first.
  await a.getByLabel('The person before').check();
  dropConnection();
  await expect(a.getByRole('status')).toHaveText('Connection lost. Trying again…');
  await a.getByRole('button', { name: 'Report and block' }).click();
  await expect(a.locator('#log')).toContainText('You will not meet this person again');

  // Someone who pressed Stop at once can still report from the first page.
  await c.getByRole('button', { name: 'Stop' }).click();
  await c.getByRole('button', { name: 'Report the last person' }).click();
  await c.getByLabel('Spam or advertising').check();
  await c.getByRole('button', { name: 'Report and block' }).click();
  await expect(c.locator('#lobby-note')).toContainText('You will not meet this person again');

  await b.getByRole('button', { name: 'Start video chat' }).click();
  await expect(b.getByRole('alert')).toContainText('cannot use MoriTV until');
  await expect(b.locator('#lobby')).toBeVisible();
  for (const p of [a, b, c, d]) await p.context().close();
});
