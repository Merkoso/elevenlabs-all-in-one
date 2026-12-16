import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { newLongformJob } from '../lib/longform';
import { snapshotVoice } from '../lib/longform-queue';

// A valid one-second mono sine wave, generated entirely offline.
function tone(rate: number, frequency: number) {
  const b = Buffer.alloc(44 + 2 * rate);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(2 * rate, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(2 * rate, 40);
  for (let i = 0; i < rate; i++) b.writeInt16LE(Math.round(6000 * Math.sin(i * 2 * Math.PI * frequency / rate)), 44 + 2 * i);
  return b;
}

function backup() {
  const script = newLongformJob('One. Two. Three.', 'Chapter', 'sentences', 100, null);
  script.revision = 8;
  const samples = [22050, 44100, 48000, 32000];
  const generations = samples.map((rate, i) => {
    const s = script.segments[i === 3 ? 1 : i];
    const id = 'take' + i;
    const voice = snapshotVoice({
      voiceId: 'narrator', modelId: 'eleven_v3', outputFormat: 'wav_' + rate
    }, 'Narrator');
    const blob = tone(rate, 220 + 110 * i);
    const text = i === 3 ? 'TWO!' : s.text;
    const savedAt = Date.now();
    script.generationIds.push(id);
    s.selected = 0;
    s.takes.push({
      ...voice, id, text, cost: 5, requestId: null, check: 'listen', trimStart: 0, trimEnd: 0, savedAt, approved: true
    });
    return {
      metadata: {
        ...voice, id, text, type: 'chunked', sizeBytes: blob.length, processingTimeMs: 100,
        filename: id + '.wav', groupId: script.id, createdAt: new Date(savedAt).toISOString(),
        requestId: null, characterCost: 5
      },
      audioBase64: blob.toString('base64')
    };
  });
  return { version: 1, jobs: [script], generations };
}

async function editor(page: Page) {
  await page.getByRole('button', { name: 'Long form', exact: true }).click();
  const region = page.getByRole('region', { name: 'Long-form studio' });
  await expect(region).toBeVisible();
  return region;
}

test('mobile draft guards, local save, reload, Unicode ending and undo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/text-to-speech');
  const studio = await editor(page);
  await studio.getByLabel('Full text').fill('First. 你好！👩‍💻 Last');
  await studio.getByLabel('Split by').selectOption('sentences');
  await studio.getByRole('button', { name: 'Save & split' }).click();
  const next = studio.getByRole('button', { name: 'Next segment' });
  await next.click();
  const middle = studio.getByLabel('Segment 2 of 3');
  await expect(middle).toHaveValue('你好！');
  await middle.fill('Edited.');
  await expect(next).toBeDisabled();
  await expect(studio.getByRole('button', { name: 'Generate missing' })).toBeDisabled();
  await expect(studio.getByRole('button', { name: 'Export WAV' })).toHaveCount(0);
  await studio.getByRole('button', { name: 'Save edit' }).click();
  await studio.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(middle).toHaveValue('你好！');
  await middle.fill('Corrected.');
  await studio.getByRole('button', { name: 'Save edit' }).click();
  await expect(next).toBeEnabled();
  await page.reload();
  await editor(page);
  await next.click();
  await expect(middle).toHaveValue('Corrected.');
  await next.click();
  await expect(studio.getByLabel('Segment 3 of 3')).toHaveValue('👩‍💻 Last');
  expect(await studio.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('restore alternate takes, compare, trim, preview join and export different-rate clips in the browser', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/text-to-speech');
  await page.getByRole('button', { name: /Storage & backup/ }).first().click();
  await page.getByLabel('Backup file').setInputFiles({
    name: 'chapter.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup()))
  });
  await page.getByRole('button', { name: 'Merge backup' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Backup merged' })).toBeVisible();
  // Reload into the saved workspace. This also tests reconstruction from
  // IndexedDB independently of the import dialog's in-memory state.
  await page.reload();
  const studio = await editor(page);
  await expect(studio.getByText('3 / 3 in mix')).toBeVisible();
  await studio.getByRole('button', { name: 'Next segment' }).click();
  await expect(studio.getByLabel('Seek in original take')).toBeAttached();
  const listen = studio.getByRole('combobox', { name: 'Listen' });
  await expect(listen).toHaveValue('1');
  await studio.getByRole('button', { name: 'A/B' }).click();
  await expect(listen).toHaveValue('0');
  await studio.getByRole('button', { name: 'A/B' }).click();
  await studio.getByRole('button', { name: 'Use take' }).click();
  await expect(studio.getByLabel('Segment 2 of 3')).toHaveValue('TWO!');
  await expect(studio.getByLabel('Seek in original take')).toBeAttached();
  await studio.getByText('Trim & pause', { exact: true }).click();
  await studio.getByLabel('Trim start (ms)').fill('100');
  await studio.getByLabel('Pause after (ms)').fill('500');
  await studio.getByRole('button', { name: 'Apply timing' }).click();
  for (const [join, duration] of [['1–2', 1.9], ['2–3', 2.4]] as const) {
    await studio.getByRole('button', { name: 'Preview join · ' + join }).click();
    const preview = studio.getByLabel('Join preview');
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(duration, 4);
  }
  await studio.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(studio.getByRole('button', { name: 'Undo approval' })).toBeEnabled();
  const download = page.waitForEvent('download');
  await studio.getByRole('button', { name: 'Export WAV' }).click();
  const data = await readFile(await (await download).path());
  expect(data.readUInt32LE(24)).toBe(44100);
  expect(data.readUInt32LE(40)).toBe(2 * 44100 * 3.4);
  await page.reload();
  await editor(page);
  await studio.getByRole('button', { name: 'Next segment' }).click();
  await expect(studio.getByLabel('Segment 2 of 3')).toHaveValue('TWO!');
});

test('insert silence inside a take, reload and remove it entirely offline', async ({page}) => {
  const outbound:string[]=[];
  page.on('request',req=>{
    const url=new URL(req.url());
    if (['http:','https:'].includes(url.protocol) && (url.hostname!=='127.0.0.1'&&url.hostname!=='localhost'||req.method()==='POST')) outbound.push(url.pathname);
  });
  await page.goto('/text-to-speech');
  await page.getByRole('button',{name:/Storage & backup/}).first().click();
  await page.getByLabel('Backup file').setInputFiles({
    name:'original.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup()))
  });
  await page.getByRole('button',{name:'Merge backup'}).click();
  await expect(page.getByRole('status').filter({hasText:'Backup merged'})).toBeVisible();
  await page.reload();
  const studio=await editor(page);
  await expect(studio.getByText('3 / 3 in mix')).toBeVisible();
  const seek=studio.getByLabel('Seek in original take');
  await seek.fill('0.5');
  await studio.getByText(/Insert silence/).click();
  await studio.getByLabel('Silence (ms)').fill('2500');
  await studio.getByRole('button',{name:'Insert at 0.500s'}).click();
  await expect(studio.getByText('0.5s · +2500 ms')).toBeVisible();
  await studio.getByRole('button',{name:'Preview edited take'}).click();
  await expect.poll(()=>studio.getByLabel('Edited take preview').evaluate((a:HTMLAudioElement)=>a.duration)).toBeCloseTo(3.5,4);
  await page.reload();
  await editor(page);
  await studio.getByText(/Insert silence/).click();
  await studio.getByRole('button',{name:'Remove pause at 500 ms'}).click();
  await expect(studio.getByText('0.5s · +2500 ms')).toHaveCount(0);
  await studio.getByRole('button',{name:'Preview edited take'}).click();
  await expect.poll(()=>studio.getByLabel('Edited take preview').evaluate((a:HTMLAudioElement)=>a.duration)).toBeCloseTo(1,4);
  expect(outbound).toEqual([]);
});
