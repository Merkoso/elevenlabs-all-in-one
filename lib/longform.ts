import { z } from 'zod';
import type { ClientJob } from './client-db';
import type { CharacterAlignment } from './models';

export const MAX_SOURCE = 100_000;
export const MAX_SEGMENTS = 500;
export const MAX_TAKES = 1_000;
export const MAX_SEGMENT = 2_000; // local editing and decoder ceiling, independent of provider limits
export const splitModes = ['smart', 'paragraphs', 'lines', 'sentences'] as const;
export type SplitMode = typeof splitModes[number];

const id = z.string().min(1).max(256);
const timestamp = z.number().int().nonnegative().safe();
// Explicit local allowlist. Provider session, account discovery data and
// adjacent text must never enter a persisted settings snapshot.
const voiceSchema = z.object({
  voiceId: id, modelId: id, voiceName: z.string().max(256),
  canStitch: z.boolean(),
  stability: z.number().finite(), similarityBoost: z.number().finite(), style: z.number().finite(),
  speed: z.number().finite(), useSpeakerBoost: z.boolean(),
  seed: z.number().int().min(0).max(4294967295).nullable(),
  outputFormat: id, applyTextNormalization: z.enum(['on', 'off', 'auto']),
  languageCode: z.string().regex(/^[a-z]{2,3}$/).optional(),
  cloneStrength: z.number().min(0).max(1).optional(),
  withTimestamps: z.boolean(), applyLanguageTextNormalization: z.boolean(),
  pronunciationDictionaryLocators: z.array(z.object({
    pronunciationDictionaryId: id, versionId: id
  }).strict()).max(3).optional()
}).strict();
export type VoiceSnapshot = z.infer<typeof voiceSchema>;
const receipt = {
  ...voiceSchema.shape, requestId: id.nullable(),
  cost: z.number().finite().nonnegative().nullable(),
  text: z.string().min(1).max(MAX_SEGMENT)
};
const takeSchema = z.object({
  ...receipt, id, savedAt: timestamp,
  check: z.enum(['aligned', 'listen', 'short']),
  approved: z.boolean(),
  trimStart: z.number().int().min(0).max(600_000),
  trimEnd: z.number().int().min(0).max(600_000),
  // Non-destructive markers use the original clock even after an earlier pause.
  silences: z.array(z.object({
    atMs: z.number().int().positive().max(600_000),
    durationMs: z.number().int().positive().max(60_000)
  }).strict()).max(50).refine(rows => rows.every((r, i) => !i || rows[i - 1].atMs < r.atMs)).optional()
}).strict();

// Only an unresolved attempt may be recovered or explicitly retried. Keep
// previous failures for accounting even after a later request succeeds.
const attemptSchema = z.object({
  ...receipt, at: timestamp, retryAt: timestamp,
  state: z.enum(['submitted', 'received', 'unknown', 'rejected']),
  message: z.string().max(512), resolved: z.boolean()
}).strict();

const segmentSchema = z.object({
  start: z.number().int().nonnegative(), end: z.number().int().positive(),
  text: z.string().max(MAX_SEGMENT),
  takes: z.array(takeSchema).max(MAX_TAKES),
  attempts: z.array(attemptSchema).max(MAX_TAKES),
  selected: z.number().int().nonnegative().nullable(),
  pauseMs: z.number().int().min(0).max(10_000)
}).strict();
const schema = z.object({
  id, kind: z.literal('longform'), projectId: id.nullable(),
  revision: z.number().int().nonnegative().safe(),
  generationIds: z.array(id).max(MAX_TAKES),
  updatedAt: timestamp, title: z.string().min(1).max(128),
  source: z.string().min(1).max(MAX_SOURCE), mode: z.enum(splitModes), baseline: voiceSchema.optional(),
  segments: z.array(segmentSchema).min(1).max(MAX_SEGMENTS)
}).strict();

export type Take = z.infer<typeof takeSchema>;
export type Attempt = z.infer<typeof attemptSchema>;
export type Segment = z.infer<typeof segmentSchema>;
export type LongformJob = z.infer<typeof schema>;

export function checkLongformJob(job: ClientJob): job is LongformJob {
  const result = schema.safeParse(job);
  if (!result.success) return false;
  const { source, segments, generationIds } = result.data;
  const ids = new Set(generationIds);
  if (ids.size !== generationIds.length) return false;
  let offset = 0;
  let failures = 0;
  for (const s of segments) {
    if (s.start !== offset || s.end <= offset || s.end - offset > MAX_SEGMENT) return false;
    offset = s.end;
    if (s.selected !== null && s.takes[s.selected]?.text !== s.text) return false;
    if (s.takes.some(t => !ids.delete(t.id))) return false;
    failures += s.attempts.length;
    if (failures > MAX_TAKES || s.attempts.slice(0, -1).some(a => !a.resolved)) return false;
  }
  return ids.size === 0 && offset === source.length;
}

export type Span = Pick<Segment, 'start' | 'end' | 'text'>;

// UTF-16 boundaries match textarea.selectionStart and String.slice. Hard
// splits only land on grapheme boundaries outside audio tags / SSML tokens.
export function splitLongform(source: string, limit: number, mode: SplitMode): Span[] {
  if (!Number.isInteger(limit) || limit < 1) throw Error('Invalid segment length.');
  if (source.length > MAX_SOURCE) throw Error('Use chapters up to 100,000 characters.');
  if (!source) return [];
  if (typeof Intl.Segmenter === 'undefined') throw Error('Update your browser to split Unicode text safely.');

  const edges = new Uint8Array(source.length + 1);
  function mark(pattern: RegExp, rank: number) {
    for (const m of source.matchAll(pattern)) edges[m.index + m[0].length] = rank;
  }
  mark(/\s+/gu, 1);
  mark(/(?:[.!?…。！？؟۔।॥]+(?!\p{N}))["'»”’）)\]}」』】]*[^\S\r\n]*/gu, 2);
  mark(/\r\n|[\n\r\u2028\u2029]/gu, 3);
  mark(/(?:\r\n|\n|\r(?!\n))[ \t]*(?:\r\n|[\n\r])[ \t\r\n]*|\u2029/gu, 4);
  const forced = { smart: 5, paragraphs: 4, lines: 3, sentences: 2 }[mode];

  const inside = new Uint8Array(source.length + 1);
  for (const m of source.matchAll(/\[[^\[\]\r\n]*\]|<\/?[a-zA-Z][^<>\r\n]*>/gu)) {
    inside.fill(1, m.index + 1, m.index + m[0].length);
  }
  const spans: Span[] = [];
  let start = 0;
  const push = (end: number) => {
    if (spans.length >= MAX_SEGMENTS) throw Error('Over 500 segments. Use Smart or split the chapter.');
    spans.push({ start, end, text: source.slice(start, end) });
    start = end;
  };
  const boundaries: number[] = [];
  for (const { index, segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(source)) {
    const end = index + segment.length;
    if (inside[end]) continue;
    if (end - start > limit) {
      // Prefer a complete sentence over a complete word. No rescanning of
      // already emitted text, even on a single unbroken Unicode token.
      const last = boundaries.at(-1);
      if (last == null || end - last > limit) throw Error('An audio tag or grapheme exceeds the segment limit.');
      const cut = boundaries.findLast(n => edges[n] >= 2) ??
        boundaries.findLast(n => edges[n] >= 1) ?? last;
      push(end - cut <= limit ? cut : last);
      boundaries.splice(0, boundaries.indexOf(start) + 1);
    }
    boundaries.push(end);
    if (edges[end] >= forced && source.slice(start, end).trim()) {
      push(end);
      boundaries.length = 0;
    }
  }
  if (start < source.length) {
    const previous = spans.at(-1);
    if (previous && !source.slice(start).trim() && source.length - previous.start <= limit) {
      previous.end = source.length;
      previous.text = source.slice(previous.start);
    } else {
      push(source.length);
    }
  }
  return spans;
}

export function newLongformJob(
  source: string, title: string, mode: SplitMode, limit: number, projectId: string | null, settings?: VoiceSnapshot
): LongformJob {
  if (!source.trim()) throw Error('Enter a script.');
  const segments = splitLongform(source, Math.min(MAX_SEGMENT, limit), mode);
  return {
    id: crypto.randomUUID(), kind: 'longform', projectId, revision: 0,
    generationIds: [], updatedAt: Date.now(), title: title.trim().slice(0, 128) || source.trim().slice(0, 48),
    source, mode, baseline: voiceSchema.safeParse(settings).data,
    segments: segments.map(s => ({ ...s, attempts: [], takes: [], selected: null, pauseMs: 0 }))
  };
}

export function selectedTake(s?: Segment) {
  return s?.selected == null ? undefined : s.takes[s.selected];
}

export function unresolved(s: Segment) {
  const a = s.attempts.at(-1);
  return a?.resolved ? undefined : a;
}

export function segmentState(s: Segment) {
  const failure = unresolved(s);
  if (failure) return failure.state === 'rejected' ? 'Stopped' : 'Check request';
  if (!s.text.trim()) return 'Skipped';
  const take = selectedTake(s);
  if (!take) return s.takes.length ? 'Edited' : 'Pending';
  if (take.approved) return 'Approved';
  return take.check === 'short' ? 'Check ending' : 'Saved';
}

// Explicit local edits never erase a take, billing receipt, or original span.
export function editSegment(s: Segment, text: string): Segment {
  if (text.length > MAX_SEGMENT) throw Error('Shorten this segment or start a new script.');
  if (text === s.text) return s;
  const match = s.takes.findLastIndex(t => t.text === text);
  return { ...s, text, selected: match < 0 ? null : match };
}

export function selectTake(s: Segment, index: number): Segment {
  if (!s.takes[index]) throw Error('Take not found.');
  return { ...s, selected: index, text: s.takes[index].text };
}

export function replaceSegment(job: LongformJob, index: number, next: Segment): LongformJob {
  const segments = job.segments.slice();
  segments[index] = next;
  return { ...job, segments, updatedAt: Date.now() };
}

// Alignment is a hint, never a guarantee. Spoken normalization (numbers,
// tags, punctuation) and missing timestamps require manual listening.
export function checkEnding(text: string, alignment?: CharacterAlignment | null): Take['check'] {
  if (!alignment?.characters.length) return 'listen';
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = alignment;
  if (characters.length !== starts.length || starts.length !== ends.length ||
      starts.some((t, i) => !Number.isFinite(t) || !Number.isFinite(ends[i]) || t < 0 ||
        t > ends[i] || (i && t < starts[i - 1])) || !(ends.at(-1)! > 0)) return 'listen';
  // Repeated identical positive timestamps may cover missing audio. Require
  // manual review even if the returned character array copies the full input.
  let repeated = 1;
  for (let i = 1; i < starts.length; i++) {
    repeated = starts[i] === starts[i-1] && ends[i] === ends[i-1] ? repeated + 1 : 1;
    if (repeated >= 4 || (repeated === starts.length && starts.length > 1)) return 'listen';
  }
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const source = normalize(text);
  const heard = normalize(characters.join(''));
  if (!heard) return 'listen';
  if (heard === source) return 'aligned';
  return source.startsWith(heard) ? 'short' : 'listen';
}
