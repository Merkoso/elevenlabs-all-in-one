import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import type { ClientHistoryItem } from '../lib/client-db';

declare global {
  interface Window { storageEngine: typeof import('../lib/client-db') }
}

// Run the real client DB against native IndexedDB in a clean origin. No server,
// test-only page globals or provider key needed in the application.
const moduleSource = ts.transpileModule(readFileSync('lib/client-db.ts', 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText;
async function open(page: Page) {
  await page.route('https://workbench.invalid/', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('https://workbench.invalid/');
  await page.addScriptTag({ content: '{const exports = {};\n' + moduleSource + '\nwindow.storageEngine = exports;}' });
}

const item: ClientHistoryItem = {
  id: 'take1', type: 'tts', text: 'Recording', voiceId: 'v', voiceName: 'Sample', modelId: 'model',
  seed: null, stability: 0.5, similarityBoost: 0, style: 0, speed: 1, useSpeakerBoost: false,
  outputFormat: 'mp3_44100_128', applyTextNormalization: 'auto', requestId: null, characterCost: null,
  filename: 'take.mp3', processingTimeMs: 200, sizeBytes: 3, createdAt: '2021-01-01T00:00:00Z'
};

test.beforeEach(async ({ page }) => open(page));

test('upgrading a v3 history preserves old, starred and project audio beyond the former hard cap', async ({ page }) => {
  const result = await page.evaluate(async item => {
    localStorage.setItem('tts-workbench-starred-takes', '["old-12"]');
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('ElevenLabsTTSWorkbenchDB', 3);
      open.onupgradeneeded = () => {
        const store = open.result.createObjectStore('generations', { keyPath: 'id' });
        const audioBlob = new Blob(['abc']);
        for (let i = 0; i < 510; i++) store.add({ ...item, id: 'old-' + i, audioBlob,
          isBestTake: i === 9, projectId: i === 1 ? 'project' : null });
      };
      open.onsuccess = () => { open.result.close(); resolve(); };
      open.onerror = () => reject(open.error);
    });
    const db = window.storageEngine;
    const alignment = { characters: ['a'], character_start_times_seconds: [0], character_end_times_seconds: [1] };
    await db.saveGenerationLocal({ ...item, alignment }, new Blob(['xyz']));
    const summaries = await db.getHistoryMetadataLocal();
    const saved = await db.getGenerationLocal(item.id);
    return {
      total: summaries.length, stars: summaries.filter(r => r.isStarred).map(r => r.id),
      old: summaries.filter(r => r.createdAt === item.createdAt).length,
      summary: summaries.find(r => r.id === item.id), alignment: saved?.metadata.alignment?.characters,
      audio: await saved?.audioBlob.text()
    };
  }, item);
  expect(result).toMatchObject({ total: 511, stars: ['old-12'], old: 510, alignment: ['a'], audio: 'xyz' });
  expect(result.summary?.hasAlignment).toBe(true);
  expect(result.summary).not.toHaveProperty('alignment');
  for (const id of ['old-1', 'old-9', 'old-12']) {
    await expect(page.evaluate(id => window.storageEngine.deleteGenerationsLocal(['old-2', id]), id)).rejects.toThrow('Nothing deleted');
  }
  expect(await page.evaluate(async () => (await window.storageEngine.getHistoryMetadataLocal()).length)).toBe(511);
});

test('two tabs cannot both submit the same job revision or merge a stale backup', async ({ page, context }) => {
  const other = await context.newPage();
  await open(other);
  const job = await page.evaluate(() => window.storageEngine.saveJobLocal({
    kind: 'test', id: 'job1', generationIds: [], projectId: null, revision: 0
  }));
  const version = await page.evaluate(async () => (await window.storageEngine.snapshotLocal()).version);
  const attempts = await Promise.allSettled([page, other].map((tab, i) => tab.evaluate(({ job, item, i }) => {
    const id = item.id + i;
    return window.storageEngine.saveJobLocal({ ...job, generationIds: [id] }, {
      metadata: { ...item, id }, audioBlob: new Blob(['abc'])
    });
  }, { job, item, i })));
  expect(attempts.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  const result = await page.evaluate(async () => {
    const { generations, jobs } = await window.storageEngine.snapshotLocal();
    return { audio: generations.map(g => g.metadata.id), job: jobs[0] };
  });
  expect(result.audio).toHaveLength(1);
  expect(result.job).toMatchObject({ generationIds: result.audio, revision: 2 });
  await expect(page.evaluate(id => window.storageEngine.deleteGenerationLocal(id), result.audio[0])).rejects.toThrow('Nothing deleted');
  await expect(other.evaluate(version => window.storageEngine.mergeLocal({
    jobs: [], projects: [], generations: [], profiles: [], customVoices: [{ voiceId: 'v', name: 'Voice' }]
  }, version), version)).rejects.toThrow('changed');
  expect(await page.evaluate(() => window.storageEngine.getCustomVoicesLocal())).toEqual([]);
});

test('a late abort or quota error rolls back every store and never reports a saved result', async ({ page }) => {
  const result = await page.evaluate(async item => {
    const db = window.storageEngine;
    const original = IDBObjectStore.prototype.put;
    const errors: string[] = [];
    for (const failure of ['quota', 'abort']) {
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'changes') {
          if (failure === 'quota') throw new DOMException('Full', 'QuotaExceededError');
          this.transaction.abort();
        }
        return original.apply(this, args);
      };
      try {
        await db.mergeLocal({ jobs: [], projects: [], customVoices: [{ voiceId: 'v', name: 'Name' }],
          profiles: [], generations: [{ metadata: item, audioBlob: new Blob(['abc']) }] });
      } catch (e) { errors.push((e as Error).name); }
    }
    IDBObjectStore.prototype.put = original;
    const state = await db.snapshotLocal();
    return { errors, recordings: state.generations.length, voices: state.customVoices.length };
  }, item);
  expect(result.errors).toHaveLength(2);
  expect(result.errors[0]).toBe('QuotaExceededError');
  expect(result).toMatchObject({ recordings: 0, voices: 0 });
});

test('denied access rejects before rendering', async ({ page }) => {
  await expect(page.evaluate(() => {
    Object.defineProperty(window, 'indexedDB', { get: () => { throw new DOMException('Storage denied', 'SecurityError'); } });
    return window.storageEngine.hasStorageLocal();
  })).rejects.toThrow('Storage denied');
});

test('saved sequence preserves order, refuses stale writes and cannot link across projects', async ({ page }) => {
  const result = await page.evaluate(async item => {
    const db = window.storageEngine;
    await db.saveProjectLocal({ id: 'one', name: 'Audio book' });
    await db.saveGenerationLocal({ ...item, projectId: 'one' }, new Blob(['abc']));
    await db.saveGenerationLocal({ ...item, id: 'foreign' }, new Blob(['xyz']));
    const assembly = { ids: [item.id, item.id], pauseMs: 200 };
    await db.updateAssemblyLocal('one', assembly);
    const stale = await db.updateAssemblyLocal('one', { ids: [], pauseMs: 0 }).then(() => false, () => true);
    const invalid = await db.updateAssemblyLocal('one', { ids: ['foreign'], pauseMs: 0 }, assembly).then(() => false, () => true);
    const saved = (await db.getProjectsLocal())[0].assembly;
    await db.deleteProjectLocal('one');
    return { stale, invalid, saved, attached: (await db.getGenerationLocal(item.id))?.metadata.projectId };
  }, item);
  expect(result).toEqual({ stale: true, invalid: true, saved: { ids: ['take1', 'take1'], pauseMs: 200 }, attached: null });
});

test('malformed legacy preferences do not lock users out of their audio', async ({ page }) => {
  const result = await page.evaluate(async item => {
    localStorage.setItem('tts-workbench-starred-takes', '{');
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('ElevenLabsTTSWorkbenchDB', 3);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('generations', { keyPath: 'id' }).add({ ...item, audioBlob: new Blob(['old']) });
      };
      open.onsuccess = () => { open.result.close(); resolve(); };
      open.onerror = () => reject(open.error);
    });
    return (await window.storageEngine.getGenerationAudioLocal(item.id))?.text();
  }, item);
  expect(result).toBe('old');
});
