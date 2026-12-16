import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

function keyButton(page: Page, configured: boolean) {
  return page.locator('header').getByRole('button', { name: configured ? 'API Key Set' : 'Set API Key' });
}

test('encrypted BYOK is isolated, omitted from HTML and actions, and removable across tabs', async ({
  baseURL, browser, page, context,
}) => {
  test.setTimeout(90_000);
  const secret = 'fixture-' + randomUUID();
  const external: string[] = [];
  if (!baseURL || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('Run privacy tests against the local test server.');
  }
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(baseURL).origin) return route.continue();
    external.push(url.origin);
    return route.abort();
  });

  // This route only contacts the provider if the user explicitly composes music.
  const response = await page.goto('/music');
  expect(response?.headers()['cache-control']).toContain('no-store');
  expect(response?.headers()['referrer-policy']).toBe('no-referrer');
  await expect(keyButton(page, false)).toBeVisible();

  const tab = await context.newPage();
  await tab.goto('/music');
  await expect(keyButton(tab, false)).toBeVisible();
  await keyButton(page, false).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('server you trust');
  await dialog.getByLabel('API Key', { exact: true }).fill(secret);
  const action = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/session'));
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  const saved = await action;
  expect(saved.headers()['cache-control']).toContain('no-store');
  expect((await saved.text()).includes(secret)).toBe(false);
  await expect(keyButton(page, true)).toBeVisible();
  await expect(keyButton(tab, true)).toBeVisible();
  const cookie = (await context.cookies()).find(c => c.name === 'elevenlabs-session');
  if (!cookie) throw new Error('Expected the sealed session cookie.');
  expect(cookie.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe('Strict');
  expect(cookie?.value.includes(secret)).toBe(false);
  expect(await page.evaluate(() => document.cookie.includes('elevenlabs-session'))).toBe(false);

  // Read a fresh HTML response with this context's cookie, without tearing down the active tab.
  const loaded = await context.request.get('/music');
  expect(loaded.ok()).toBe(true);
  const html = await loaded.text();
  expect(html.includes(secret)).toBe(false);
  expect(html.includes(cookie.value)).toBe(false);
  expect(await page.evaluate(value => JSON.stringify([localStorage, sessionStorage]).includes(value), secret)).toBe(false);
  const independent = await browser.newContext({ baseURL });
  try {
    const other = await independent.newPage();
    await other.goto('/music');
    await expect(keyButton(other, false)).toBeVisible();
    await expect(keyButton(page, true)).toBeVisible();
    // An unguessable nonexistent fixture never targets an actual user's file.
    const retired = await independent.request.get('/api/audio/' + randomUUID() + '.mp3');
    expect(retired.status()).toBe(404);
  } finally {
    await independent.close();
  }
  await keyButton(page, true).click();
  await expect(dialog.getByLabel('New API Key')).toHaveValue('');
  await dialog.getByRole('button', { name: 'Remove API Key' }).click();
  await expect(keyButton(page, false)).toBeVisible();
  await expect(keyButton(tab, false)).toBeVisible();
  expect((await context.cookies()).some(c => c.name === 'elevenlabs-session')).toBe(false);
  expect(external).toEqual([]);
});

if (process.env.WORKBENCH_FIXTURE === '1') {
  test('mocked catalog and paid dialogue action omit credentials in all Flight responses', async ({ page, context, baseURL }) => {
    test.setTimeout(100_000);
    if (!baseURL || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname)) {
      throw new Error('Use the local mock provider.');
    }
    const key = 'fixture-' + randomUUID();
    const saved = await context.request.post('/api/session', { headers: { Origin: new URL(baseURL).origin }, data: { key } });
    expect(saved.ok()).toBe(true);
    const cookie = (await context.cookies()).find(c => c.name === 'elevenlabs-session');
    if (!cookie) throw new Error('Missing fixture cookie.');
    const checks: Promise<boolean>[] = [];
    let logged = false;
    page.on('console', message => { logged ||= message.text().includes(key); });
    page.on('response', response => {
      if (response.request().method() !== 'POST' && response.request().resourceType() !== 'document') return;
      checks.push(response.text().then(text =>
        !text.includes(key) && !text.includes(cookie.value) && !!response.headers()['cache-control']?.includes('no-store')
      ));
    });

    await page.goto('/text-to-dialogue');
    await expect(keyButton(page, true)).toBeVisible({ timeout: 15_000 });
    // Wait until the mock account has replaced the bundled voice list.
    await expect(page.getByLabel('Voice for line 1').locator('option:enabled')).toHaveCount(1, { timeout: 15_000 });
    for (const index of [1, 2]) {
      await page.getByLabel('Voice for line ' + index).selectOption({ label: 'Adam' });
      await page.getByLabel('Text for line ' + index).fill('Synthetic dialogue ' + index);
    }
    await page.getByRole('button', { name: 'Generate dialogue' }).click();
    await expect(page.getByRole('link', { name: 'Download MP3' })).toBeVisible({ timeout: 15_000 });
    expect(checks.length).toBeGreaterThanOrEqual(4);
    expect((await Promise.all(checks)).every(Boolean)).toBe(true);
    expect(logged).toBe(false);
  });
}
