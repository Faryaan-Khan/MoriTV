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

  // You are on the left, and each side sees the area of the other but nothing more exact.
  const box = async (id: string) => (await a.locator(id).boundingBox())!;
  expect((await box('#local')).x).toBeLessThan((await box('#remote')).x);
  await expect(a.locator('#tag')).toHaveText('Centre');
  await expect(a.locator('#tag').getByRole('img', { name: 'Mauritius' })).toBeVisible();
  await expect(a.locator('#my-tag')).toContainText('Centre');

  // The real model looks at the real video and clears it.
  await expect(a.locator('#remote')).not.toHaveClass(/covered/, { timeout: 20_000 });

  await a.getByRole('textbox', { name: 'Write a message' }).fill('Bonzour <b>twa</b>');
  await a.getByRole('button', { name: 'Send' }).click();
  await expect(b.locator('#log .them')).toHaveText('Bonzour <b>twa</b>');

  const c = await visitor(browser);
  await b.getByRole('button', { name: 'Next' }).click();
  await receivingVideo(c);
  await a.getByRole('button', { name: 'Stop' }).click();
  await a.getByRole('button', { name: 'Leave' }).click();
  await expect(a.locator('#lobby')).toBeVisible();
  await expect(a.getByRole('button', { name: 'Report the last person' })).toBeVisible();
  for (const p of [a, b, c]) await p.context().close();
});

test('stop hangs up and waits here, out of the queue, until start', async ({ browser }) => {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    const Original = RTCPeerConnection;
    const calls: RTCPeerConnection[] = [];
    Object.assign(window, { calls });
    window.RTCPeerConnection = class extends Original {
      constructor(config?: RTCConfiguration) {
        super(config);
        calls.push(this);
      }
    };
  });
  const a = await visitor(context);
  const b = await visitor(browser);
  await receivingVideo(a);
  await receivingVideo(b);

  await a.getByRole('button', { name: 'Stop' }).click();
  await expect(a.getByRole('status')).toHaveText('You stopped, so nobody can see or hear you.');
  await expect(a.locator('#lobby')).toBeHidden();
  const open = () =>
    a.evaluate(
      () =>
        (window as unknown as { calls: RTCPeerConnection[] }).calls.filter(
          (c) => c.signalingState !== 'closed',
        ).length,
    );
  expect(await open()).toBe(0);
  // They still see themselves, and can report the person they just left.
  await expect(a.locator('#local')).toHaveJSProperty('paused', false);
  await expect(a.getByRole('button', { name: 'Report', exact: true })).toBeEnabled();

  // B looks for someone else for longer than it takes the rules to relax, and does not get A.
  await expect(b.getByRole('status')).toHaveText('Looking for someone…');
  await b.waitForTimeout(10_000);
  await expect(b.getByRole('status')).toHaveText('Looking for someone…');
  expect(await open()).toBe(0);

  await a.getByRole('button', { name: 'Start' }).click();
  await receivingVideo(a);
  await receivingVideo(b);
  for (const p of [a, b]) await p.context().close();
});

test('a blurred still stands in until the call connects, then the blurred video', async ({
  browser,
}) => {
  const stuck = await browser.newContext({ permissions: ['camera', 'microphone'] });
  await stuck.addInitScript(() => {
    RTCPeerConnection.prototype.setRemoteDescription = () => new Promise(() => undefined);
  });
  const a = await visitor(stuck);
  await expect(a.locator('#seeker')).toBeVisible();
  await expect(a.locator('#backdrop')).toBeHidden();
  const b = await visitor(browser);
  await expect(a.getByRole('status')).toHaveText('Connecting you to someone…');
  await expect(a.locator('#backdrop')).toBeVisible();
  await expect(a.locator('#seeker')).toBeHidden();
  await expect(a.locator('#backdrop')).toHaveJSProperty('width', 20);
  await expect(a.locator('#backdrop')).toHaveCSS('filter', /blur/);
  await expect(a.locator('#remote')).toHaveClass(/covered/);
  // A did not share a location, and this machine's address says nothing about a country.
  await expect(b.locator('#tag')).toBeHidden();
  for (const p of [a, b]) await p.context().close();
});

test('the microphone and camera buttons are icons with names, and say when they are off', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('#ui-lang').selectOption('en');
  await page.locator('#birthday').fill('1995-03-12');
  await page.locator('#agree').check();
  await page.getByRole('button', { name: 'Start video chat' }).click();
  for (const name of ['Mic', 'Camera']) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
  }
  const enabled = () =>
    page
      .locator('#local')
      .evaluate((v: HTMLVideoElement) =>
        (v.srcObject as MediaStream).getTracks().map((t) => t.enabled),
      );
  expect(await enabled()).toEqual([false, false]);
  await page.locator('#ui-lang').selectOption('fr');
  await expect(page.getByRole('button', { name: 'Caméra' })).toBeVisible();
});

test('a camera that goes away while the location is being found does not join', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await real(constraints);
      stream.getVideoTracks()[0]!.stop();
      return stream;
    };
  });
  await page.goto('/');
  await page.locator('#ui-lang').selectOption('en');
  await page.locator('#birthday').fill('1995-03-12');
  await page.locator('#agree').check();
  await page.getByRole('button', { name: 'Start video chat' }).click();
  await expect(page.getByRole('alert')).toContainText('needs your camera');
  await expect(page.locator('#room')).toBeHidden();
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

test('a birthday nobody could type is taken for a slip, not remembered', async ({ browser }) => {
  const today = new Date().toISOString().slice(0, 10);
  const page = await visitor(browser, today);
  await expect(page.getByText('You are 0 years old.')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('too recent');
  await expect(page.getByRole('button', { name: 'I am 18 or over' })).toBeHidden();
  await page.locator('#birthday').fill('1995-03-12');
  await page.getByRole('button', { name: 'Start video chat' }).click();
  await expect(page.locator('#room')).toBeVisible();
  await page.context().close();
});

for (const [looks, passes] of [
  [40, true],
  [20, false],
] as const) {
  test(`someone blocked who looks ${looks} ${passes ? 'can' : 'cannot'} undo it`, async ({
    browser,
  }) => {
    const context = await browser.newContext();
    // The real guess needs a real face, so only the model is replaced here.
    await context.route(/face-age-.*\.js/, (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `export const loadFaceAge = async () => async () => ${looks};`,
      }),
    );
    const page = await visitor(context, `${new Date().getFullYear() - 15}-01-01`);
    await page.getByRole('button', { name: 'I am 18 or over' }).click();
    await page.getByRole('button', { name: 'Check my face' }).click();
    if (passes) await expect(page.getByText('Enter your date of birth again')).toBeVisible();
    else await expect(page.getByText('The check could not tell')).toBeVisible();
    if (!passes) {
      await page.getByRole('button', { name: 'Close' }).click();
      await page.getByRole('button', { name: 'I am 18 or over' }).click();
      await expect(page.getByRole('button', { name: 'Check my face' })).toBeHidden();
      await page.getByRole('button', { name: 'Close' }).click();
    }
    await page.locator('#birthday').fill('1995-03-12');
    await page.getByRole('button', { name: 'Start video chat' }).click();
    if (passes) await expect(page.locator('#room')).toBeVisible();
    else await expect(page.getByRole('alert')).toContainText('18 or over');
    await context.close();
  });
}

test('the face check wants a face', async ({ browser }) => {
  const page = await visitor(browser, `${new Date().getFullYear() - 15}-01-01`);
  await page.getByRole('button', { name: 'I am 18 or over' }).click();
  await page.getByRole('button', { name: 'Check my face' }).click();
  await expect(page.getByText('We cannot see one clear face')).toBeVisible({ timeout: 20_000 });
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
  await expect(a.getByRole('status')).toHaveText('Connecting you to someone…');
  await d.getByRole('button', { name: 'Stop' }).click();
  const c = await visitor(browser);
  await receivingVideo(c);

  await a.getByRole('button', { name: 'Report', exact: true }).click();
  await a.getByLabel('Harassment or threats').check();
  await a.getByRole('button', { name: 'Report and block' }).click();
  await expect(a.locator('#report-dialog')).toBeVisible(); // It asks who first.
  await a.getByLabel('The person before').check();
  dropConnection();
  await expect(a.getByRole('status')).toHaveText('The connection dropped, trying again…');
  await a.getByRole('button', { name: 'Report and block' }).click();
  await expect(a.locator('#log')).toContainText('you will not meet this person again');

  // Someone who left at once can still report from the first page.
  await c.getByRole('button', { name: 'Stop' }).click();
  await c.getByRole('button', { name: 'Leave' }).click();
  await c.getByRole('button', { name: 'Report the last person' }).click();
  await c.getByLabel('Spam or advertising').check();
  await c.getByRole('button', { name: 'Report and block' }).click();
  await expect(c.locator('#lobby-note')).toContainText('you will not meet this person again');

  // B has been waiting on the call screen since Stop, and the ban reaches them there.
  await expect(b.getByRole('alert')).toContainText('cannot use MoriTV until');
  await b.getByRole('button', { name: 'Start video chat' }).click();
  await expect(b.getByRole('alert')).toContainText('cannot use MoriTV until');
  await expect(b.locator('#lobby')).toBeVisible();
  for (const p of [a, b, c, d]) await p.context().close();
});
