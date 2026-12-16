import type { CharacterAlignment } from '@/lib/models';

export type ClientHistoryItem = {
  id: string;
  type: 'tts' | 'dialogue' | 'chunked' | 'sts' | 'sts-batch';
  text: string;
  voiceId: string;
  voiceName: string;
  modelId: string;
  seed: number | null;
  stability: number;
  similarityBoost: number;
  style: number;
  speed: number;
  useSpeakerBoost: boolean;
  outputFormat: string;
  applyTextNormalization: string;
  requestId: string | null;
  characterCost: number | null;
  filename: string;
  audioUrl?: string; // Client-generated URL
  alignmentFilename?: string | null;
  processingTimeMs: number;
  sizeBytes: number;
  createdAt: string;
  dialogueLines?: { text: string; voiceId: string }[];
  chunkText?: string;
  chunks?: string[];
  projectId?: string | null; // Associated workspace project
  isBestTake?: boolean;
  isStarred?: boolean;
  zeroRetention?: boolean;
  hasAlignment?: boolean; // Summary only. Full timing arrays are loaded on demand.
  alignment?: CharacterAlignment | null;
  normalizedAlignment?: CharacterAlignment | null;
  languageCode?: string;
  cloneStrength?: number;
  pronunciationDictionaryLocators?: { pronunciationDictionaryId: string; versionId: string }[];
  groupId?: string | null;
  takeNumber?: number;
  batchItems?: {
    id: string;
    originalName: string;
    filename: string;
    audioUrl: string;
    voiceId: string;
    voiceName: string;
    processingTimeMs: number;
    sizeBytes: number;
  }[];
};

const DB_NAME = 'ElevenLabsTTSWorkbenchDB';
export type ClientCustomVoice = {
  voiceId: string;
  name: string;
  previewUrl?: string;
  isCustom?: boolean;
  labels?: Record<string, string>;
  createdAt?: string;
};

export type ClientProject = {
  id: string;
  name: string;
  description?: string;
  assembly?: { ids: string[]; pauseMs: number };
  createdAt: string;
  updatedAt: string;
};

export type ClientJob = {
  id: string;
  projectId: string | null;
  generationIds: string[];
  revision: number;
  kind: string;
};

export type ClientProfile = {
  id: string;
  createdAt: string;
  settings: Record<string, string>;
};

type Recording = { metadata: ClientHistoryItem; audioBlob: Blob };
type NewRecording = { metadata: Omit<ClientHistoryItem, 'createdAt'>; audioBlob: Blob };
type StoredRecord = ClientHistoryItem & { audioBlob: Blob };

export type Workspace = {
  projects: ClientProject[];
  customVoices: ClientCustomVoice[];
  generations: Recording[];
  jobs: ClientJob[];
  profiles: ClientProfile[];
};

const DB_VERSION = 4;
const stores = ['projects', 'customVoices', 'generations', 'jobs', 'profiles'] as const;
type Store = typeof stores[number];
const conflict = () => new Error('Data changed in another tab. Refresh and try again.');

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    let blocked = false;
    req.onblocked = () => {
      blocked = true;
      reject(new Error('Close older Workbench tabs to finish the database upgrade, then reload.'));
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      if (blocked) return req.result.close();
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onupgradeneeded = event => {
      const db = req.result;
      for (const name of stores) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: name === 'customVoices' ? 'voiceId' : 'id' });
        }
      }
      if (!db.objectStoreNames.contains('changes')) db.createObjectStore('changes');
      // Keep the legacy list for rollback. Its IDs are copied once, never reapplied on reload.
      if (event.oldVersion === 0) return;
      let ids: unknown;
      try {
        ids = JSON.parse(localStorage.getItem('tts-workbench-starred-takes') || '[]');
      } catch { return; } // A broken legacy preference must never block access to saved audio.
      if (!Array.isArray(ids)) return;
      const store = req.transaction!.objectStore('generations');
      for (const id of new Set(ids)) {
        if (typeof id !== 'string') continue;
        const item = store.get(id);
        item.onsuccess = () => {
          if (item.result) store.put({ ...item.result, isStarred: true });
        };
      }
    };
  });
}

const source = Math.random().toString(36);

function notifyChange() {
  window.dispatchEvent(new Event('workbench-storage-write'));
  // A notification failure must never turn a committed result into a failed save.
  try {
    const channel = new BroadcastChannel(DB_NAME);
    channel.postMessage(source);
    channel.close();
  } catch { /* Older browsers can refresh on focus. */ }
}

export function subscribeToStorageChanges(refresh: () => void) {
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(DB_NAME);
    channel.onmessage = e => { if (e.data !== source) refresh(); };
  } catch { /* Focus fallback below. */ }
  if (!channel) window.addEventListener('focus', refresh);
  return () => {
    channel?.close();
    window.removeEventListener('focus', refresh);
  };
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Work callbacks may only await requests from this transaction. Never await
// decoding, network access or file reads while an IndexedDB transaction is open.
async function transact<T>(
  names: readonly Store[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>
): Promise<T> {
  const db = await openDB();
  try {
    const writing = mode === 'readwrite';
    const tx = db.transaction([...names, 'changes'], mode, writing ? { durability: 'strict' } : {});
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted. No changes were made.'));
    });
    try {
      const result = await work(tx);
      if (writing) {
        // A cheap snapshot token prevents a stale import plan from being committed.
        const changes = tx.objectStore('changes');
        await request(changes.put(crypto.getRandomValues(new Uint32Array(4)).join('-'), 'version'));
      }
      await finished;
      if (writing) notifyChange();
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* Already aborted by the browser. */ }
      await finished.catch(() => undefined);
      throw error;
    }
  } finally {
    db.close();
  }
}

function unpack({ audioBlob, ...metadata }: StoredRecord): Recording {
  return { metadata, audioBlob };
}

function pack({ metadata, audioBlob }: Recording): StoredRecord {
  const record = { ...metadata, audioBlob };
  delete record.audioUrl;
  delete record.hasAlignment;
  if (record.batchItems) record.batchItems = record.batchItems.map(item => ({ ...item, audioUrl: '' }));
  return record;
}

async function addRecording(tx: IDBTransaction, { metadata, audioBlob }: NewRecording) {
  if (!audioBlob.size) throw new Error('An empty recording cannot be saved.');
  if (metadata.projectId && !await request(tx.objectStore('projects').getKey(metadata.projectId))) {
    // The project may have been removed while the request was in flight.
    metadata = { ...metadata, projectId: null };
  }
  await request(tx.objectStore('generations').add(pack({
    metadata: { ...metadata, sizeBytes: audioBlob.size, createdAt: new Date().toISOString() }, audioBlob
  })));
}

export function saveGenerationLocal(metadata: NewRecording['metadata'], audioBlob: Blob) {
  return transact(['generations', 'projects'], 'readwrite', tx => addRecording(tx, { metadata, audioBlob }));
}

export function getGenerationLocal(id: string): Promise<Recording | undefined> {
  return transact(['generations'], 'readonly', async tx => {
    const item = await request(tx.objectStore('generations').get(id));
    return item && unpack(item);
  });
}

export async function getGenerationAudioLocal(id: string): Promise<Blob | null> {
  return (await getGenerationLocal(id))?.audioBlob ?? null;
}

function newest(a: { createdAt?: string }, b: { createdAt?: string }) {
  return (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
}

function readAll<T>(name: Store): Promise<T[]> {
  return transact([name], 'readonly', tx => request(tx.objectStore(name).getAll()));
}

export async function getGenerationsLocal(): Promise<Recording[]> {
  return (await readAll<StoredRecord>('generations')).sort(newest).map(unpack);
}

export function hasStorageLocal(): Promise<boolean> {
  return transact(['generations'], 'readonly', async tx => {
    await request(tx.objectStore('generations').count());
    return true;
  });
}

async function summaries(store: IDBObjectStore) {
  const result: ClientHistoryItem[] = [];
  let range: IDBKeyRange | undefined;
  // Bound peak memory for histories with large timing arrays. Keep those
  // arrays and the Blob handles out of the list retained by React.
  for (;;) {
    const records: StoredRecord[] = await request(store.getAll(range, 32));
    for (const record of records) {
      const { metadata } = unpack(record);
      metadata.sizeBytes = record.audioBlob.size;
      metadata.hasAlignment = !!(metadata.alignment || metadata.normalizedAlignment);
      delete metadata.alignment;
      delete metadata.normalizedAlignment;
      result.push(metadata);
    }
    if (records.length < 32) return result;
    range = IDBKeyRange.lowerBound(records[records.length - 1].id, true);
  }
}

export function getHistoryMetadataLocal(): Promise<ClientHistoryItem[]> {
  return transact(['generations'], 'readonly', async tx =>
    (await summaries(tx.objectStore('generations'))).sort(newest));
}

export function getStorageInventoryLocal() {
  return transact(['generations', 'projects', 'jobs', 'profiles'], 'readonly', async tx => ({
    projects: await request<ClientProject[]>(tx.objectStore('projects').getAll()),
    profiles: await request<ClientProfile[]>(tx.objectStore('profiles').getAll()),
    generations: await summaries(tx.objectStore('generations')),
    linked: new Set<string>((await request<ClientJob[]>(tx.objectStore('jobs').getAll()))
      .flatMap(job => job.generationIds))
  }));
}

export function toggleStarLocal(id: string): Promise<string[]> {
  return transact(['generations'], 'readwrite', async tx => {
    const store = tx.objectStore('generations');
    const item = await request(store.get(id));
    if (!item) throw conflict();
    item.isStarred = !item.isStarred;
    await request(store.put(item));
    return (await summaries(store)).filter(record => record.isStarred).map(record => record.id);
  });
}

export function selectBestTakeLocal(groupId: string, takeId: string): Promise<void> {
  return transact(['generations'], 'readwrite', async tx => {
    const store = tx.objectStore('generations');
    const records: StoredRecord[] = await request(store.getAll());
    const group = records.filter(record => record.groupId === groupId);
    if (!groupId || !group.some(record => record.id === takeId)) throw conflict();
    for (const item of group) {
      const isBestTake = item.id === takeId;
      if (isBestTake !== !!item.isBestTake) store.put({ ...item, isBestTake });
    }
  });
}

export function protectedGeneration(item: ClientHistoryItem, inUse: Set<string>) {
  return !!(item.isStarred || item.isBestTake || item.projectId || inUse.has(item.id));
}

export function deleteGenerationsLocal(ids: string[]): Promise<void> {
  return transact(['jobs', 'generations'], 'readwrite', async tx => {
    const jobs: ClientJob[] = await request(tx.objectStore('jobs').getAll());
    const inUse = new Set(jobs.flatMap(job => job.generationIds));
    const store = tx.objectStore('generations');
    for (const id of new Set(ids)) {
      const item = await request(store.get(id));
      if (!item) throw conflict();
      if (protectedGeneration(item, inUse)) {
        throw new Error('A selected recording is starred, marked best or used by a project or job. Nothing deleted.');
      }
      store.delete(id);
    }
  });
}

export const deleteGenerationLocal = (id: string) => deleteGenerationsLocal([id]);

export function saveCustomVoicesBulkLocal(voices: ClientCustomVoice[]): Promise<void> {
  return transact(['customVoices'], 'readwrite', async tx => {
    const store = tx.objectStore('customVoices');
    for (const voice of voices) {
      store.put({ ...voice, createdAt: voice.createdAt || new Date().toISOString() });
    }
  });
}

export const saveCustomVoiceLocal = (voice: ClientCustomVoice) => saveCustomVoicesBulkLocal([voice]);

export async function getCustomVoicesLocal(): Promise<ClientCustomVoice[]> {
  return (await readAll<ClientCustomVoice>('customVoices')).sort(newest);
}

export function deleteCustomVoiceLocal(voiceId: string) {
  return transact(['customVoices'], 'readwrite', async tx => {
    await request(tx.objectStore('customVoices').delete(voiceId));
  });
}

export function clearCustomVoicesLocal() {
  return transact(['customVoices'], 'readwrite', async tx => {
    await request(tx.objectStore('customVoices').clear());
  });
}

export async function getProjectsLocal() {
  return (await readAll<ClientProject>('projects')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function saveProjectLocal(project: Omit<ClientProject, 'createdAt' | 'updatedAt'> & { createdAt?: string }) {
  if (project.assembly?.ids.length) throw Error('Save the project before adding recordings.');
  return transact(['projects'], 'readwrite', async tx => {
    const now = new Date().toISOString();
    await request(tx.objectStore('projects').add({ ...project, createdAt: project.createdAt ?? now, updatedAt: now }));
  });
}

type Assembly = NonNullable<ClientProject['assembly']>;

export function updateAssemblyLocal(projectId: string, assembly: Assembly, previous?: Assembly): Promise<void> {
  return transact(['projects', 'generations'], 'readwrite', async tx => {
    const projects = tx.objectStore('projects');
    const project: ClientProject | undefined = await request(projects.get(projectId));
    if (!project || project.assembly?.pauseMs !== previous?.pauseMs ||
        project.assembly?.ids.length !== previous?.ids.length ||
        project.assembly?.ids.some((id, i) => previous?.ids[i] !== id)) throw conflict();
    if (!Number.isInteger(assembly.pauseMs) || assembly.pauseMs < 0 ||
        assembly.pauseMs > 10000 || assembly.ids.length > 10000) throw Error('Invalid sequence size or gap.');
    const clips = tx.objectStore('generations');
    for (const id of new Set(assembly.ids)) {
      const row = await request(clips.get(id));
      if (row?.projectId !== projectId || !row.audioBlob?.size) {
        throw Error('The sequence requires available recordings from this project.');
      }
    }
    await request(projects.put({ ...project, assembly, updatedAt: new Date().toISOString() }));
  });
}

export function deleteProjectLocal(projectId: string) {
  return transact(['projects', 'jobs', 'generations'], 'readwrite', async tx => {
    const jobs: ClientJob[] = await request(tx.objectStore('jobs').getAll());
    if (jobs.some(job => job.projectId === projectId)) {
      throw new Error('This project has saved jobs. Remove those jobs first. Recordings will be kept.');
    }
    const audio = tx.objectStore('generations');
    for (const item of await request(audio.getAll())) {
      if (item.projectId === projectId) audio.put({ ...item, projectId: null });
    }
    await request(tx.objectStore('projects').delete(projectId));
  });
}

export async function getJobsLocal<T extends ClientJob = ClientJob>(kind?: string): Promise<T[]> {
  const jobs = await readAll<T>('jobs');
  return kind ? jobs.filter(job => job.kind === kind) : jobs;
}

export function saveJobLocal<T extends ClientJob>(job: T, result?: NewRecording): Promise<T> {
  return transact(['jobs', 'projects', 'generations'], 'readwrite', async tx => {
    const store = tx.objectStore('jobs');
    const current: ClientJob | undefined = await request(store.get(job.id));
    if ((current?.revision ?? 0) !== job.revision || (current && (current.kind !== job.kind || current.projectId !== job.projectId))) throw conflict();
    if (job.projectId && !await request(tx.objectStore('projects').getKey(job.projectId))) throw conflict();
    if (result) {
      if (!job.generationIds.includes(result.metadata.id) || (result.metadata.projectId ?? null) !== job.projectId) {
        throw new Error('The recording is not linked to this job and project.');
      }
      await addRecording(tx, result);
    }
    const existing = new Set(current?.generationIds);
    for (const id of new Set(job.generationIds)) {
      if (existing.has(id)) continue;
      const item = await request(tx.objectStore('generations').get(id));
      if (!item || (item.projectId ?? null) !== job.projectId) throw conflict();
    }
    const next = { ...job, revision: job.revision + 1 };
    await request(store.put(next));
    return next;
  });
}

export function deleteJobLocal(id: string, revision: number) {
  return transact(['jobs'], 'readwrite', async tx => {
    const store = tx.objectStore('jobs');
    const current = await request(store.get(id));
    if (!current || current.revision !== revision) throw conflict();
    await request(store.delete(id));
  });
}

export function snapshotLocal(): Promise<Workspace & { version?: string }> {
  return transact(stores, 'readonly', async tx => ({
    version: await request(tx.objectStore('changes').get('version')),
    projects: await request(tx.objectStore('projects').getAll()),
    customVoices: await request(tx.objectStore('customVoices').getAll()),
    generations: (await request(tx.objectStore('generations').getAll())).map(unpack),
    jobs: await request(tx.objectStore('jobs').getAll()),
    profiles: await request(tx.objectStore('profiles').getAll())
  }));
}

export function mergeLocal(data: Workspace, expectedVersion?: string) {
  return transact(stores, 'readwrite', async tx => {
    if (await request(tx.objectStore('changes').get('version')) !== expectedVersion) throw conflict();
    for (const store of ['projects', 'customVoices', 'jobs', 'profiles'] as const) {
      for (const entry of data[store]) tx.objectStore(store).add(entry);
    }
    for (const row of data.generations) tx.objectStore('generations').add(pack(row));
  });
}

export function deleteProfileLocal(id: string) {
  return transact(['profiles'], 'readwrite', async tx => {
    await request(tx.objectStore('profiles').delete(id));
  });
}
