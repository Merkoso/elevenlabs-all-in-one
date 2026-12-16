import { expect, test, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { readFile } from 'node:fs/promises';
import { newLongformJob } from '../lib/longform';
import { snapshotVoice } from '../lib/longform-queue';

const createdAt = '2024-07-07T12:34:56.000Z';
const project = { id: 'myProject', name: 'Narration', createdAt, updatedAt: createdAt };
const metadata = {
  id: 'sample', type: 'tts', text: '[bright] Hello', voiceId: 'v', voiceName: 'Narrator', modelId: 'eleven_v3',
  seed: null, stability: 0.5, similarityBoost: 0, style: 0, speed: 1, useSpeakerBoost: false,
  outputFormat: 'mp3_44100_128', applyTextNormalization: 'auto', requestId: null, characterCost: null,
  filename: 'take.mp3', processingTimeMs: 200, sizeBytes: 3, createdAt, projectId: project.id,
  alignment: { characters: ['a'], character_start_times_seconds: [0], character_end_times_seconds: [1] }
};
const legacy = {
  version: 1, exportedAt: createdAt, projects: [project],
  customVoices: [{ voiceId: 'v', name: 'Narrator' }, { voiceId: 'v2', name: 'Other' }],
  generations: [{ metadata, audioBase64: 'YWJj' }]
};

async function panel(page: Page) {
  await page.goto('/text-to-speech');
  await page.getByRole('button', { name: /Storage & backup/ }).first().click();
  await expect(page.getByText(/recordings · .*of local audio/)).toBeVisible();
}

function load(page: Page, data: object | Buffer) {
  const zip = Buffer.isBuffer(data);
  return page.getByLabel('Backup file').setInputFiles({
    name: zip ? 'backup.zip' : 'backup.json', mimeType: zip ? 'application/zip' : 'application/json',
    buffer: zip ? data : Buffer.from(JSON.stringify(data))
  });
}

async function merge(page: Page) {
  await page.getByRole('button', { name: 'Merge backup' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Backup merged' })).toBeVisible();
}

async function download(page: Page, name: string) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name, exact: true }).click();
  return readFile(await (await download).path());
}

test('legacy JSON to isolated project and full ZIP, restore settings separately and deduplicate', async ({ page, browser }) => {
  await page.addInitScript(() => {
    localStorage.setItem('tts-workbench-text', 'Private first draft');
    localStorage.setItem('tts-workbench-custom-tags', JSON.stringify([{ tag: '[bright]', label: 'Bright' }, { tag: '[sad]', label: 'Sad' }]));
    localStorage.setItem('tts-workbench-api-key', 'SENTINEL-KEY');
    localStorage.setItem('workbench:pending:test', 'SENTINEL-PENDING');
  });
  await panel(page);
  await load(page, { ...legacy, generations: [...legacy.generations, {
    metadata: { ...metadata, projectId: null, id: 'spare', voiceId: 'v2', text: 'Secret spare' }, audioBase64: 'eHl6'
  }] });
  await merge(page);
  await page.getByLabel('Project to export').selectOption(project.id);
  const bytes = await download(page, 'Export project');
  const projectZip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const json = await projectZip.file('workspace-metadata.json')!.async('string');
  expect(JSON.parse(json)).toMatchObject({
    scope: 'project', projects: [project], customVoices: [{ voiceId: 'v' }],
    generations: [{ metadata }]
  });
  expect(json).toContain('[bright]');
  expect(json).not.toMatch(/Private first draft|Secret spare|\[sad\]|SENTINEL/);
  expect(await projectZip.file('audio/sample.bin')!.async('string')).toBe('abc');

  const workspace = await download(page, 'Export workspace');
  const zip = await JSZip.loadAsync(workspace, { checkCRC32: true });
  const manifest = await zip.file('workspace-metadata.json')!.async('string');
  expect(manifest).toContain('Private first draft');
  expect(manifest).toContain('Secret spare');
  expect(manifest).not.toContain('SENTINEL');

  const dest = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    await panel(dest);
    await load(dest, workspace);
    await merge(dest);
    await expect(dest.getByText(/2 recordings · 6 B of local audio/)).toBeVisible();
    await load(dest, workspace);
    await expect(dest.getByText('Everything is already here.')).toBeVisible();
    await dest.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await dest.evaluate(() => localStorage.getItem('tts-workbench-text'))).not.toBe('Private first draft');
    dest.once('dialog', dialog => dialog.accept());
    await Promise.all([
      dest.waitForEvent('load'),
      dest.getByRole('button', { name: 'Apply profile' }).click()
    ]);
    expect(await dest.evaluate(() => localStorage.getItem('tts-workbench-text'))).toBe('Private first draft');
  } finally {
    await dest.close();
  }
});

test('legacy ZIP rejects missing audio, bad CRC, duplicates and unsafe paths before any write', async ({ page }) => {
  await panel(page);
  const data = { ...legacy, version: 2, generations: [{ metadata }] };
  const zip = new JSZip();
  zip.file('workspace-metadata.json', JSON.stringify(data));
  await load(page, await zip.generateAsync({ type: 'nodebuffer' }));
  await expect(page.getByRole('alert').filter({ hasText: /missing recording/i })).toBeVisible();
  zip.file('audio/sample.mp3', 'abc');
  const valid = await zip.generateAsync({ type: 'nodebuffer' });
  const damaged = Buffer.from(valid);
  damaged[damaged.indexOf('abc')] ^= 1;
  await load(page, damaged);
  await expect(page.getByRole('alert').filter({ hasText: /CRC32/i })).toBeVisible();
  await load(page, { ...legacy, generations: [...legacy.generations, ...legacy.generations] });
  await expect(page.getByRole('alert').filter({ hasText: /duplicate/i })).toBeVisible();
  zip.file('../outside.txt', 'x');
  await load(page, await zip.generateAsync({ type: 'nodebuffer' }));
  await expect(page.getByRole('alert').filter({ hasText: /Invalid ZIP/ })).toBeVisible();
  await expect(page.getByText(/0 recordings · 0 B of local audio/)).toBeVisible();
  await load(page, valid);
  await merge(page);
  await expect(page.getByText(/1 recordings · 3 B of local audio/)).toBeVisible();
});

test('job collisions re-link imported selections and preserve both versions of the bytes', async ({ page }) => {
  await panel(page);
  const job = newLongformJob(metadata.text, 'Chapter', 'smart', 128, project.id);
  job.revision = 2;
  job.generationIds = [metadata.id];
  job.segments[0].takes = [{
    ...snapshotVoice({ voiceId: metadata.voiceId, modelId: metadata.modelId }, metadata.voiceName),
    id: metadata.id, savedAt: 1, approved: true, trimStart: 0, trimEnd: 0, check: 'listen',
    text: metadata.text, cost: null, requestId: null
  }];
  job.segments[0].selected = 0;
  const zip = new JSZip();
  zip.file('workspace-metadata.json', JSON.stringify({
    version: 3, scope: 'project', projects: [{ ...project, assembly: { ids: [metadata.id, metadata.id], pauseMs: 240 } }], jobs: [job],
    generations: [{ metadata: { ...metadata, groupId: job.id } }]
  }));
  for (const content of ['abc', 'xyz']) {
    zip.file('audio/sample.bin', content);
    await load(page, await zip.generateAsync({ type: 'nodebuffer' }));
    if (content === 'xyz') await expect(page.getByText(/Conflicting IDs/)).toBeVisible();
    await merge(page);
  }
  const result = await JSZip.loadAsync(await download(page, 'Export workspace'));
  const manifest = JSON.parse(await result.file('workspace-metadata.json')!.async('string'));
  expect(manifest.jobs).toHaveLength(2);
  const recordings: string[] = [];
  for (const entry of manifest.jobs) {
    const id = entry.segments[0].takes[entry.segments[0].selected].id;
    expect(entry.generationIds).toEqual([id]);
    expect(manifest.projects).toContainEqual(expect.objectContaining({
      id: entry.projectId, assembly: { ids: [id, id], pauseMs: 240 }
    }));
    expect(manifest.generations).toContainEqual({ metadata: expect.objectContaining({ id, groupId: entry.id }) });
    recordings.push(await result.file('audio/' + id + '.bin')!.async('string'));
  }
  expect(recordings.sort()).toEqual(['abc', 'xyz']);
});

test('mobile storage warning and cleanup delete only the selected unprotected recording', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'estimate', { value: async () => ({ usage: 9850, quota: 10000 }) });
  });
  await panel(page);
  const dialog = page.getByRole('dialog', { name: /Storage & backup/ });
  await expect(dialog.getByText('Low storage.', { exact: false })).toBeVisible();
  await load(page, { ...legacy, generations: [
    ...legacy.generations,
    { metadata: { ...metadata, projectId: null, id: 'keep', text: 'Keep', isStarred: true }, audioBase64: 'YWJj' },
    { metadata: { ...metadata, projectId: null, id: 'best', text: 'Best', isBestTake: true }, audioBase64: 'YWJj' },
    { metadata: { ...metadata, projectId: null, id: 'other', text: 'Other' }, audioBase64: 'YWJj' },
    { metadata: { ...metadata, projectId: null, id: 'remove', text: 'Disposable' }, audioBase64: 'YWJj' }
  ] });
  await merge(page);
  await expect(dialog.getByRole('checkbox')).toHaveCount(2);
  await dialog.getByRole('checkbox', { name: /Disposable/ }).check();
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByRole('button', { name: /Delete selected/ }).click();
  await expect(dialog.getByText(/4 recordings · 12 B of local audio/)).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /Other/ })).toHaveCount(1);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.reload();
  await panel(page);
  await expect(page.getByText(/4 recordings · 12 B of local audio/)).toBeVisible();
});
