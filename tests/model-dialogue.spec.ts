import { test, expect } from '@playwright/test';

test('dialogue page validates the entire script without a key, on mobile and desktop', async ({ page }) => {
  test.setTimeout(90000);
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/text-to-dialogue');
    await expect(page.getByRole('heading', { name: 'Text to Dialogue' })).toBeVisible();
    const model = page.getByRole('combobox', { name: 'Model' });
    await expect(model).toHaveValue('eleven_v3');
    await expect(model.getByRole('option')).toHaveCount(2);
    await model.selectOption('eleven_v4');
    await page.getByRole('button', { name: 'Add line' }).click();
    await page.getByLabel('Text for line 1').fill('x'.repeat(1000));
    await page.getByLabel('Text for line 2').fill('y'.repeat(1000));
    await page.getByLabel('Text for line 3').fill('🌎');
    await expect(page.getByText('2001 / 2000', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Remove line 3' }).click();
    await expect(page.getByText('2000 / 2000', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Generate dialogue' })).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  expect(pageErrors).toEqual([]);
});

if (process.env.WORKBENCH_FIXTURE === '1') {
  test('mocked v4 dialogue respects a budget and saves one take with seed zero and alignment', async ({ page, context, baseURL }) => {
    test.setTimeout(90000);
    if (!baseURL || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname)) {
      throw Error('Use the local mock provider.');
    }
    const session = await context.request.post('/api/session', {
      headers: { Origin: new URL(baseURL).origin }, data: { key: 'fixture-' + crypto.randomUUID() },
    });
    expect(session.ok()).toBe(true);
    await page.goto('/text-to-dialogue');
    for (const i of [1, 2]) {
      const voice = page.getByLabel('Voice for line ' + i);
      await expect(voice.getByRole('option', { name: 'Select an available voice' })).toBeAttached({ timeout: 15000 });
      await voice.selectOption({ label: 'Adam' });
      await page.getByLabel('Text for line ' + i).fill('Take' + i);
    }
    await page.getByRole('combobox', { name: 'Model' }).selectOption('eleven_v4');
    await page.getByLabel('Seed (optional)').fill('0');
    await page.getByLabel('Estimated credit limit').fill('9');
    const generate = page.getByRole('button', { name: 'Generate dialogue' });
    await expect(generate).toBeDisabled();
    await page.getByLabel('Estimated credit limit').fill('10');
    await expect(generate).toBeEnabled();
    await generate.click();
    await expect(page.getByRole('link', { name: 'Download MP3' })).toBeVisible({ timeout: 15000 });
    await page.reload();
    const recorded = await page.evaluate(async () => {
      const entries = await new Promise<Array<{
        modelId: string; seed: number; alignment: { characters: string[] }; characterCost: number;
        requestId: string; audioBlob: Blob;
      }>>((resolve, reject) => {
        const open = indexedDB.open('ElevenLabsTTSWorkbenchDB');
        open.onsuccess = () => {
          const rows = open.result.transaction('generations').objectStore('generations').getAll();
          rows.onsuccess = () => { resolve(rows.result); open.result.close(); };
          rows.onerror = () => reject(rows.error);
        };
        open.onerror = () => reject(open.error);
      });
      return entries.map(item => ({
        model: item.modelId, seed: item.seed, alignment: item.alignment.characters.join(''),
        cost: item.characterCost, hasId: Boolean(item.requestId), hasAudio: item.audioBlob.size > 0,
      }));
    });
    expect(recorded).toEqual([{ model: 'eleven_v4', seed: 0, alignment: 'Take1 Take2', cost: 11, hasId: true, hasAudio: true }]);
  });
}
