import { nanoid } from 'nanoid';
import { z } from 'zod';
import { mergeLocal, snapshotLocal, type ClientJob, type Workspace } from './client-db';
import { checkLongformJob } from './longform';
import { exportSettings, newProfile, profileSchema, profileWithTags, projectTags, sameSettings, tags } from './portable-profile';
import { makeBackup, maxClips, openBackup } from './portable-zip';

const id = z.string().regex(/^[\w-]{1,256}$/).refine(value => !Object.hasOwn(Object.prototype, value));
const date = z.string().datetime({ offset: true });
const nonnegative = z.number().finite().nonnegative();
const filename = z.string().min(1).max(1024).refine(name =>
  !/[\\/]/.test(name) && !Array.from(name).some(c => c.charCodeAt(0) < 32));
const project = z.object({
  id: id.refine(value => value !== 'all'), name: z.string().min(1),
  createdAt: date, updatedAt: date, description: z.string().optional(),
  assembly: z.object({ ids: z.array(id).max(maxClips), pauseMs: nonnegative.int().max(10000) }).optional()
});
const voice = z.object({
  voiceId: id, name: z.string(), isCustom: z.boolean().optional(), createdAt: date.optional(),
  labels: z.record(z.string(), z.string()).nullish().transform(value => value ?? undefined),
  previewUrl: z.string().nullish().transform(value => {
    if (!value) return undefined;
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search) return value;
    } catch { /* No invalid or signed URL in a portable archive. */ }
    return undefined;
  })
});
const alignment = z.object({
  characters: z.array(z.string()), character_start_times_seconds: z.array(nonnegative),
  character_end_times_seconds: z.array(nonnegative)
}).refine(value => value.characters.length === value.character_start_times_seconds.length &&
  value.characters.length === value.character_end_times_seconds.length);
const dialogueLine = z.object({ id: z.string().optional(), text: z.string(), voiceId: z.string() });
const metadata = z.object({
  id, type: z.enum(['tts', 'chunked', 'dialogue', 'sts', 'sts-batch']),
  text: z.string(), voiceId: z.string(), voiceName: z.string(), modelId: z.string(),
  seed: z.number().finite().nullable(), stability: z.number().finite(), similarityBoost: z.number().finite(),
  style: z.number().finite(), speed: z.number().finite(), useSpeakerBoost: z.boolean(),
  outputFormat: z.string(), applyTextNormalization: z.string(), requestId: z.string().nullable(),
  characterCost: nonnegative.nullable(),
  filename: filename.refine(name => /\.(?:mp3|wav|pcm|opus|ulaw|alaw|ogg|webm|flac|aiff?|aac|m4a|mp4|wma|bin|zip)$/i.test(name)
    || (!name.includes('.') && name.endsWith('_v2v'))),
  processingTimeMs: nonnegative, sizeBytes: nonnegative.int(),
  createdAt: date, dialogueLines: z.array(dialogueLine).optional(), chunkText: z.string().optional(),
  chunks: z.array(z.string()).optional(), projectId: id.nullish(), groupId: id.nullish(),
  takeNumber: nonnegative.int().optional(), isBestTake: z.boolean().optional(), isStarred: z.boolean().optional(),
  zeroRetention: z.boolean().optional(), alignmentFilename: filename.nullish(), alignment: alignment.nullish(), normalizedAlignment: alignment.nullish(),
  languageCode: z.string().optional(), cloneStrength: z.number().finite().optional(),
  pronunciationDictionaryLocators: z.array(z.object({
    pronunciationDictionaryId: z.string(), versionId: z.string()
  })).optional(),
  batchItems: z.array(z.object({
    id, originalName: z.string(), filename, voiceId: z.string(), voiceName: z.string(),
    processingTimeMs: nonnegative, sizeBytes: nonnegative.int(), audioUrl: z.unknown().transform(() => '')
  })).optional()
});

const manifestSchema = z.object({
  version: z.union([z.literal(1), z.literal(2), z.literal(3)]), exportedAt: date.optional(),
  scope: z.enum(['project', 'workspace']).optional(),
  projects: z.array(project).max(maxClips).default([]),
  customVoices: z.array(voice).max(maxClips).default([]),
  customTags: tags.optional(),
  profiles: z.array(profileSchema).max(1000).default([]),
  jobs: z.array(z.custom<ClientJob>(job => checkLongformJob(job as ClientJob))).max(maxClips).default([]),
  generations: z.array(z.object({ metadata, audioBase64: z.string().optional() })).max(maxClips)
});

function unique(values: string[]) {
  if (new Set(values).size !== values.length) throw Error('The backup contains duplicate IDs.');
}

function validateManifest(source: unknown) {
  const data = manifestSchema.parse(source);
  const projects = new Set(data.projects.map(p => p.id));
  const history = new Map(data.generations.map(g => [g.metadata.id, g.metadata]));
  unique(data.projects.map(p => p.id));
  unique(data.jobs.map(j => j.id));
  unique(data.customVoices.map(v => v.voiceId));
  unique(data.profiles.map(p => p.id));
  unique(data.generations.map(g => g.metadata.id));
  if (data.version === 3 && !data.scope) throw Error('Missing backup scope.');
  if (data.scope === 'project' && projects.size !== 1) throw Error('Expected exactly one project.');
  for (const item of [...history.values(), ...data.jobs]) {
    if (item.projectId ? !projects.has(item.projectId) : data.scope === 'project') throw Error('Missing project.');
  }
  const groupProjects = new Map<string, string | null>();
  for (const item of history.values()) {
    if (!item.groupId) continue;
    const owner = item.projectId ?? null;
    if (groupProjects.has(item.groupId) && groupProjects.get(item.groupId) !== owner) {
      throw Error('A take group belongs to two projects.');
    }
    groupProjects.set(item.groupId, owner);
  }
  for (const project of data.projects) {
    for (const id of project.assembly?.ids ?? []) {
      const row = history.get(id);
      if (row?.projectId !== project.id || row.type === 'sts-batch') throw Error('A sequence references missing audio.');
    }
  }
  for (const job of data.jobs) {
    id.parse(job.id);
    if (!job.revision || !checkLongformJob(job)) throw Error('Invalid job state.');
    for (const segment of job.segments) {
      for (const take of segment.takes) {
        const item = history.get(take.id);
        if (!item || (item.projectId ?? null) !== job.projectId || item.groupId !== job.id ||
            item.voiceId !== take.voiceId || item.modelId !== take.modelId || item.text !== take.text) {
          throw Error('A job references a missing or inconsistent take.');
        }
      }
    }
  }
  return data;
}

function audioPath(item: z.infer<typeof metadata>, version: number) {
  const extension = version === 2 ? item.filename.split('.').pop() || 'wav' : 'bin';
  return 'audio/' + item.id + '.' + extension;
}

function mime(format: string) {
  switch (format.split('_')[0]) {
    case 'wav': return 'audio/wav';
    case 'mp3': return 'audio/mpeg';
    case 'opus': return 'audio/ogg';
    case 'pcm': return 'audio/pcm';
    default: return 'application/octet-stream';
  }
}

function checkSize(item: z.infer<typeof metadata>, blob: Blob) {
  // v1/v2 STS batches held expiring blob: links and a zero-byte history
  // placeholder. Keep their metadata, but never treat it as recovered audio.
  if (!blob.size && item.type === 'sts-batch') return;
  if (!blob.size || item.sizeBytes !== blob.size) throw Error('A recording is empty or has a different size.');
}

export async function exportBackup(projectId: string | null) {
  const snapshot = await snapshotLocal();
  const projects = snapshot.projects.filter(p => !projectId || p.id === projectId);
  const jobs = snapshot.jobs.filter(j => !projectId || j.projectId === projectId);
  const clips = snapshot.generations.filter(g => !projectId || g.metadata.projectId === projectId);
  const voices = new Set<string>();
  const scripts: string[] = [];
  for (const { metadata: item } of clips) {
    voices.add(item.voiceId);
    scripts.push(item.text);
    for (const line of [...item.dialogueLines ?? [], ...item.batchItems ?? []]) voices.add(line.voiceId);
  }
  for (const job of jobs) {
    if (!checkLongformJob(job)) throw Error('Unsupported or invalid job. No partial backup was created.');
    scripts.push(job.source);
    if (job.baseline) voices.add(job.baseline.voiceId);
    for (const segment of job.segments) {
      scripts.push(segment.text);
      for (const attempt of segment.attempts) voices.add(attempt.voiceId);
    }
  }
  const profiles = projectId ? [] : snapshot.profiles;
  const { values, skippedSettings } = exportSettings(!!projectId);
  if (projectId) {
    const used = projectTags(scripts, values);
    if (used.length) profiles.push(profileWithTags(used));
  } else if (Object.keys(values).length) {
    const current = newProfile(values);
    if (!profiles.some(p => sameSettings(p, current))) profiles.unshift(current);
  }
  const data = validateManifest({
    version: 3, scope: projectId ? 'project' : 'workspace', exportedAt: new Date().toISOString(),
    projects, profiles, jobs,
    customVoices: snapshot.customVoices.filter(v => !projectId || voices.has(v.voiceId)),
    generations: clips.map(g => ({ metadata: g.metadata }))
  });
  const recordings = clips.map(({ audioBlob }, i) => {
    const item = data.generations[i].metadata;
    checkSize(item, audioBlob);
    return { path: audioPath(item, 3), blob: audioBlob };
  });
  const blob = await makeBackup(JSON.stringify(data), recordings);
  const name = projectId ? 'project-' + projectId : 'workspace';
  return {
    blob, skippedSettings, filename: 'workbench-' + name + '-' + data.exportedAt!.slice(0, 10) + '.zip',
    placeholders: recordings.filter(row => row.blob.size === 0).length
  };
}

async function readBackup(file: File): Promise<Workspace> {
  const { text, zip, files } = await openBackup(file);
  const data = validateManifest(JSON.parse(text));
  if ((data.version === 1) !== !zip) throw Error('File type and backup version do not match.');
  const generations: Workspace['generations'] = [];
  for (const { metadata: item, audioBase64 } of data.generations) {
    let audioBlob: Blob;
    if (zip) {
      const name = audioPath(item, data.version);
      const entry = zip.file(name);
      if (!files.delete(name) || !entry) throw Error('Missing recording in backup.');
      audioBlob = new Blob([await entry.async('arraybuffer')], { type: mime(item.outputFormat) });
    } else {
      if (audioBase64 === undefined) throw Error('Missing audio in legacy backup.');
      const bytes = Uint8Array.from(atob(audioBase64), c => c.charCodeAt(0));
      audioBlob = new Blob([bytes], { type: mime(item.outputFormat) });
    }
    checkSize(item, audioBlob);
    generations.push({ metadata: item, audioBlob });
  }
  if (files.size) throw Error('The archive contains unreferenced files.');
  if (data.customTags?.length) data.profiles.push(profileWithTags(data.customTags, data.exportedAt));
  return { generations, projects: data.projects, jobs: data.jobs, customVoices: data.customVoices, profiles: data.profiles };
}

async function sameAudio(a: Blob, b: Blob) {
  if (a.size !== b.size) return false;
  const step = 1024 ** 2;
  for (let i = 0; i < a.size; i += step) {
    const left = new Uint8Array(await a.slice(i, i + step).arrayBuffer());
    const right = new Uint8Array(await b.slice(i, i + step).arrayBuffer());
    if (left.some((value, index) => value !== right[index])) return false;
  }
  return true;
}

function byId<T extends { id: string }>(items: T[]) {
  return new Map(items.map(item => [item.id, item]));
}

// Keep identical records. A changed job or take group needs fresh IDs for
// the whole group so its selected takes can never point at unrelated audio.
export async function planImport(file: File) {
  const incoming = await readBackup(file);
  const current = await snapshotLocal();
  const projects = byId(current.projects);
  const jobs = byId(current.jobs);
  const clips = new Map(current.generations.map(g => [g.metadata.id, g]));
  const voices = new Map(current.customVoices.map(v => [v.voiceId, v]));
  const localGroups = new Set(current.generations.map(g => g.metadata.groupId));
  const projectIds = new Map<string, string>();
  const groupIds = new Map<string, string>();
  const clipIds = new Map<string, string>();
  const output: Workspace = { projects: [], generations: [], profiles: [], jobs: [], customVoices: [] };
  let keptVoices = 0;

  for (const v of incoming.customVoices) {
    const old = voices.get(v.voiceId);
    if (!old) output.customVoices.push(v);
    else if (JSON.stringify(voice.parse(old)) !== JSON.stringify(v)) keptVoices++;
  }
  for (const job of incoming.jobs) {
    const old = jobs.get(job.id);
    if (old ? JSON.stringify(old) !== JSON.stringify(job) : localGroups.has(job.id)) groupIds.set(job.id, nanoid());
  }
  for (const { metadata: item, audioBlob } of incoming.generations) {
    const old = clips.get(item.id);
    if (old && (JSON.stringify(metadata.parse(old.metadata)) !== JSON.stringify(item) ||
        !await sameAudio(old.audioBlob, audioBlob))) clipIds.set(item.id, nanoid());
    if (item.groupId && (clipIds.has(item.id) || (!old && localGroups.has(item.groupId)))) {
      groupIds.set(item.groupId, nanoid());
    }
  }

  // A sequence is owned by a project. Copy the project when a referenced
  // recording changed even if the sequence still has the same original IDs.
  for (const p of incoming.projects) {
    const old = projects.get(p.id);
    if (!old) {
      output.projects.push(p);
      continue;
    }
    const changedSequence = p.assembly?.ids.some(id => {
      const group = clips.get(id)?.metadata.groupId;
      return clipIds.has(id) || (group && groupIds.has(group));
    });
    if (changedSequence || JSON.stringify(project.parse(old)) !== JSON.stringify(p)) {
      const next = nanoid();
      projectIds.set(p.id, next);
      output.projects.push({ ...p, id: next, name: p.name + ' (imported)' });
    }
  }
  for (const job of incoming.jobs) {
    if (job.projectId && projectIds.has(job.projectId)) groupIds.set(job.id, nanoid());
  }
  for (const { metadata: item } of incoming.generations) {
    if (item.projectId && projectIds.has(item.projectId) && item.groupId && !groupIds.has(item.groupId)) {
      groupIds.set(item.groupId, nanoid());
    }
  }
  for (const row of incoming.generations) {
    const item = row.metadata;
    if (clips.has(item.id)) {
      if (item.projectId && projectIds.has(item.projectId)) clipIds.set(item.id, nanoid());
      if (item.groupId && groupIds.has(item.groupId)) clipIds.set(item.id, nanoid());
      if (!clipIds.has(item.id)) continue;
      item.id = clipIds.get(item.id)!;
    }
    if (item.projectId) item.projectId = projectIds.get(item.projectId) ?? item.projectId;
    if (item.groupId) item.groupId = groupIds.get(item.groupId) ?? item.groupId;
    output.generations.push(row);
  }
  for (const p of output.projects) {
    if (p.assembly) p.assembly.ids = p.assembly.ids.map(id => clipIds.get(id) ?? id);
  }
  for (const job of incoming.jobs) {
    if (jobs.has(job.id) && !groupIds.has(job.id)) continue;
    if (!checkLongformJob(job)) throw Error('Invalid job.');
    job.id = groupIds.get(job.id) ?? job.id;
    if (job.projectId) job.projectId = projectIds.get(job.projectId) ?? job.projectId;
    job.generationIds = job.generationIds.map(id => clipIds.get(id) ?? id);
    for (const s of job.segments) for (const take of s.takes) take.id = clipIds.get(take.id) ?? take.id;
    output.jobs.push(job);
  }
  for (const profile of incoming.profiles) {
    const key = 'tts-workbench-active-project-id';
    const remap = projectIds.get(profile.settings[key]);
    if (remap) profile.settings[key] = remap;
    if (current.profiles.some(p => sameSettings(p, profile))) continue;
    if (current.profiles.some(p => p.id === profile.id)) profile.id = nanoid();
    output.profiles.push(profile);
  }
  return {
    data: output, version: current.version, keptVoices,
    remapped: projectIds.size + groupIds.size + clipIds.size,
    audioBytes: output.generations.reduce((total, g) => total + g.audioBlob.size, 0),
    placeholders: output.generations.filter(row => !row.audioBlob.size).length
  };
}

export type ImportPlan = Awaited<ReturnType<typeof planImport>>;

export const commitImport = (plan: ImportPlan) => mergeLocal(plan.data, plan.version);
