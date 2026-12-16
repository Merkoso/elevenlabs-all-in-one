import { nanoid } from 'nanoid';
import { z } from 'zod';
import { mergeLocal, snapshotLocal, type ClientProfile } from './client-db';

const prefix = 'tts-workbench-';
const tagsKey = prefix + 'custom-tags';
const settings = [
  'elevenlabs-global-volume',
  ...[
    'active-project-id', 'active-tab', 'chunk-text', 'custom-tags', 'dialogue-lines', 'dialogue-model-id', 'favorites',
    'preferences', 'seed', 'seed-locked', 'selected-voice-id', 'similarity', 'snippets', 'stability', 'takes-count',
    'text', 'theme-color', 'theme-mode', 'tts-model-id', 'v2v-model-id', 'voice-chunking',
    'voice-dialogue', 'voice-expressive', 'voice-v2v', 'zen-mode', 'zoom-level'
  ].map(key => prefix + key)
];

export const tags = z.array(z.object({ tag: z.string().min(1), label: z.string() })).max(10000);
const arrays = new Map<string, z.ZodTypeAny>([
  ['custom-tags', tags],
  ['preferences', z.object({
    style: z.number().finite(), speed: z.number().finite(), boost: z.boolean(), format: z.string(),
    normalization: z.enum(['auto', 'on', 'off']), timings: z.boolean(), language: z.string(),
    clone: z.string(), dictionary: z.string(), version: z.string()
  }).strict()],
  ['snippets', z.array(z.object({ id: z.string(), title: z.string(), text: z.string() }).strict())],
  ['favorites', z.array(z.string())],
  ['dialogue-lines', z.array(z.object({ id: z.string().optional(), text: z.string(), voiceId: z.string() }).strict())]
]);

function validSetting(key: string, value: string) {
  if (!settings.includes(key) || value.length > 5 * 1024 * 1024) return false;
  const name = key.startsWith(prefix) ? key.slice(prefix.length) : key;
  const list = arrays.get(name);
  if (list) {
    try { return list.safeParse(JSON.parse(value)).success; } catch { return false; }
  }
  switch (name) {
    case 'seed-locked': case 'zen-mode': return ['false', 'true'].includes(value);
    case 'theme-mode': return ['light', 'dark'].includes(value);
    case 'theme-color': return ['zinc', 'blue', 'green', 'purple', 'amber'].includes(value);
    case 'active-tab': return ['expressive', 'chunking', 'dialogue', 'voice2voice', 'history', 'assembly'].includes(value);
    case 'takes-count': return /^(?:[1-9]|10)$/.test(value);
    case 'zoom-level': return Number.isInteger(Number(value)) && Number(value) >= 50 && Number(value) <= 300;
    case 'elevenlabs-global-volume': case 'similarity': case 'stability':
      return Number(value) >= 0 && Number(value) <= 1;
    default: return true;
  }
}

export const profileSchema = z.object({
  id: z.string().regex(/^[\w-]{1,256}$/),
  createdAt: z.string().datetime(),
  settings: z.record(z.string(), z.string()).refine(values =>
    Object.entries(values).every(([key, value]) => validSetting(key, value)))
}).strict();

export function newProfile(values: ClientProfile['settings'], createdAt = new Date().toISOString()): ClientProfile {
  return profileSchema.parse({ id: nanoid(), createdAt, settings: values });
}

function currentSettings(): ClientProfile['settings'] {
  const values: ClientProfile['settings'] = {};
  for (const key of settings) {
    const value = localStorage.getItem(key);
    if (value !== null) values[key] = value;
  }
  return values;
}

export function projectTags(scripts: string[], settings: ClientProfile['settings']) {
  const list = tags.parse(JSON.parse(settings[tagsKey] || '[]'));
  return list.filter(({ tag }) => scripts.some(script => script.includes(tag)));
}

export function profileWithTags(list: z.infer<typeof tags>, createdAt?: string) {
  return newProfile({ [tagsKey]: JSON.stringify(list) }, createdAt);
}

export function sameSettings(a: ClientProfile, b: ClientProfile) {
  return Object.keys(a.settings).length === Object.keys(b.settings).length &&
    Object.keys(a.settings).every(key => a.settings[key] === b.settings[key]);
}

export function exportSettings(onlyTags: boolean) {
  // A damaged legacy editor preference must not prevent an audio backup.
  if (!onlyTags) window.dispatchEvent(new Event('workbench-flush-drafts'));
  let skippedSettings = false;
  const values: ClientProfile['settings'] = {};
  for (const key of onlyTags ? [tagsKey] : settings) {
    try {
      const value = localStorage.getItem(key);
      if (value === null) continue;
      if (validSetting(key, value)) values[key] = value;
      else skippedSettings = true;
    } catch { skippedSettings = true; }
  }
  return { values, skippedSettings };
}

function captureProfile() {
  window.dispatchEvent(new Event('workbench-flush-drafts'));
  return newProfile(currentSettings());
}

// Import adds profiles to IndexedDB only. Applying one is an explicit, separate
// operation because localStorage cannot join an IndexedDB transaction.
export async function applyProfile(profile: ClientProfile) {
  const target = profileSchema.parse(profile).settings;
  const { profiles, version } = await snapshotLocal();
  if (!profiles.some(p => p.id === profile.id)) throw new Error('This profile was removed. Refresh and retry.');
  const previous = captureProfile();
  if (target[tagsKey]) {
    const merged = tags.parse(JSON.parse(previous.settings[tagsKey] ?? '[]'));
    for (const item of tags.parse(JSON.parse(target[tagsKey]))) {
      if (!merged.some(t => t.tag.toLowerCase() === item.tag.toLowerCase())) merged.push(item);
    }
    target[tagsKey] = JSON.stringify(merged);
  }
  if (!profiles.some(p => sameSettings(p, previous))) {
    await mergeLocal({ projects: [], generations: [], customVoices: [], jobs: [], profiles: [previous] }, version);
  }
  if (!sameSettings(previous, captureProfile())) throw new Error('Drafts changed. Retry once editing has stopped.');
  const changed: string[] = [];
  try {
    for (const [key, value] of Object.entries(target)) {
      localStorage.setItem(key, value);
      changed.push(key);
    }
  } catch (error) {
    for (const key of changed.reverse()) {
      if (previous.settings[key] === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, previous.settings[key]);
    }
    throw error;
  }
  window.dispatchEvent(new Event('workbench-profile-restored'));
  window.location.reload();
}
