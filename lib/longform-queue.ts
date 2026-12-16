import type { TtsWorkbenchRequest, generateSpeechWorkbench } from '../app/actions/create-speech-workbench';
import type { ClientHistoryItem } from './client-db';
import {
  type Attempt, type LongformJob, type Segment, type Take, type VoiceSnapshot, checkEnding,
  MAX_SEGMENT, MAX_TAKES, replaceSegment, selectedTake, unresolved
} from './longform';
import { DEFAULT_OUTPUT_FORMAT, estimateCredits, getModelCapabilities, STITCH_MAX_AGE_MS } from './models';
import { speechRequestSchema } from './model-requests';

export type LongformSettings = Omit<TtsWorkbenchRequest, 'text'>;
export type Recording = { metadata: Omit<ClientHistoryItem, 'createdAt'>; audioBlob: Blob };
export type Save = (job: LongformJob, result?: Recording) => Promise<LongformJob>;
export type Scope = 'missing' | number;

export function planLongform(job: LongformJob, settings: LongformSettings, scope: Scope, cap: number) {
  const { modelId, model } = settings;
  const caps = getModelCapabilities(modelId, model);
  const limit = Math.min(MAX_SEGMENT, caps.maxCharacters ?? MAX_SEGMENT);
  const indexes: number[] = [];
  let units = 0;
  let credits: number | null = 0;
  let remaining = 0;
  for (const [i, s] of job.segments.entries()) {
    if (!s.text.trim() || (scope === 'missing' ? selectedTake(s) || unresolved(s) : i !== scope)) continue;
    remaining++;
    // A hard, user-approved UTF-16 input cap. Provider prices and reported
    // character-cost can differ. Keep narration order, never skip ahead.
    if (units + s.text.length > cap || indexes.length + 1 !== remaining || !Number.isSafeInteger(cap)) continue;
    if (s.text.length > limit) throw Error('Segment ' + (i + 1) + ' exceeds the current model limit of ' + limit + '.');
    indexes.push(i);
    units += s.text.length;
    const estimate = estimateCredits(s.text, modelId, model);
    credits = estimate == null || credits == null ? null : credits + estimate;
  }
  if (indexes.length + job.generationIds.length > MAX_TAKES) throw Error('Use a new chapter after 1,000 takes.');
  return { indexes, units, remaining, credits };
}

export function buildRequest(job: LongformJob, index: number, settings: LongformSettings, now: number): TtsWorkbenchRequest {
  const caps = getModelCapabilities(settings.modelId, settings.model);
  const s = job.segments[index];
  if (!caps.tts || !settings.voiceId.trim()) throw Error('Select a supported speech model and voice.');
  if (!/^(wav_|mp3_)/.test(settings.outputFormat ?? DEFAULT_OUTPUT_FORMAT)) {
    throw Error('Select MP3 or WAV for local preview and assembly.');
  }
  if (settings.seed != null && (!Number.isInteger(settings.seed) || settings.seed < 0 || settings.seed > 4294967295)) {
    throw Error('Use an integer seed between 0 and 4294967295 or clear it.');
  }
  const req: TtsWorkbenchRequest = { ...settings, text: s.text, withTimestamps: caps.alignment && settings.withTimestamps !== false };
  // Never reuse context from an unrelated single-take editor.
  delete req.previousText;
  delete req.previousRequestIds;
  delete req.nextText;
  delete req.nextRequestIds;
  for (const side of ['previous', 'next'] as const) {
    const neighbor = job.segments[index + (side === 'previous' ? -1 : 1)];
    if (!neighbor?.text.trim()) continue;
    const take = selectedTake(neighbor);
    if (caps.stitching && settings.enableLogging !== false && take?.requestId && take.canStitch &&
        take.modelId === settings.modelId && take.voiceId === settings.voiceId &&
        now >= take.savedAt && now - take.savedAt < STITCH_MAX_AGE_MS) {
      req[side === 'previous' ? 'previousRequestIds' : 'nextRequestIds'] = [take.requestId];
    } else if (caps.continuity) {
      req[side === 'previous' ? 'previousText' : 'nextText'] = neighbor.text;
    }
  }
  const parsed = speechRequestSchema.safeParse(req);
  if (!parsed.success) throw Error(parsed.error.issues[0].message);
  return { ...req, ...parsed.data };
}

export function snapshotVoice(request: LongformSettings, voiceName: string): VoiceSnapshot {
  return {
    canStitch: request.enableLogging !== false,
    voiceId: request.voiceId, voiceName: voiceName.slice(0, 256), modelId: request.modelId,
    stability: request.stability ?? 0.5, similarityBoost: request.similarityBoost ?? 0.75,
    style: request.style ?? 0, speed: request.speed ?? 1, useSpeakerBoost: request.useSpeakerBoost ?? false,
    seed: request.seed ?? null, outputFormat: request.outputFormat ?? DEFAULT_OUTPUT_FORMAT,
    applyTextNormalization: request.applyTextNormalization ?? 'auto',
    languageCode: request.languageCode, cloneStrength: request.cloneStrength,
    withTimestamps: request.withTimestamps !== false,
    applyLanguageTextNormalization: !!request.applyLanguageTextNormalization,
    pronunciationDictionaryLocators: request.pronunciationDictionaryLocators?.map(
      ({ pronunciationDictionaryId, versionId }) => ({ pronunciationDictionaryId, versionId })
    )
  };
}

export function settingsChanges(job: LongformJob, settings: LongformSettings) {
  const next = snapshotVoice(settings, '');
  const previous = job.segments.map(selectedTake).filter((t): t is Take => !!t);
  const references = previous.length ? previous : job.baseline ? [job.baseline] : [];
  return (Object.keys(next) as (keyof VoiceSnapshot)[]).filter(key => key !== 'voiceName' &&
    references.some(before => JSON.stringify(before[key]) !== JSON.stringify(next[key])));
}

export function checkCredits(limit: number | undefined, estimate: number | null, spent = 0) {
  if (limit === undefined) return;
  if (!Number.isFinite(limit) || limit <= 0 || estimate === null || spent + estimate > limit) {
    throw Error('Credit estimate unavailable or exceeds the remaining run limit.');
  }
}

function updateAttempt(s: Segment, update: Partial<Attempt>): Segment {
  return { ...s, attempts: [...s.attempts.slice(0, -1), { ...s.attempts.at(-1)!, ...update }] };
}

type Receipt = {
  id: string; audioBase64: string; filename: string; requestId: string | null;
  characterCost: number | null; processingTimeMs: number;
  contentType?: string; outputFormat?: string | null;
} & Pick<ClientHistoryItem, 'alignment' | 'normalizedAlignment'>;

export function receivedTake(job: LongformJob, index: number, receipt: Receipt) {
  const s = job.segments[index];
  const a = unresolved(s);
  if (!a) throw Error('No matching pending request.');
  const outputFormat = receipt.outputFormat ?? a.outputFormat;
  const data = atob(receipt.audioBase64);
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i);
  if (!bytes.length) throw Error('Empty audio response. Check provider history before retrying.');
  const audioBlob = new Blob([bytes], { type: receipt.contentType ?? (outputFormat.startsWith('wav') ? 'audio/wav' : 'audio/mpeg') });
  const result: Recording = {
    metadata: {
      id: receipt.id, type: 'chunked', text: a.text,
      voiceId: a.voiceId, voiceName: a.voiceName, modelId: a.modelId,
      stability: a.stability, similarityBoost: a.similarityBoost, style: a.style, speed: a.speed,
      useSpeakerBoost: a.useSpeakerBoost, seed: a.seed, applyTextNormalization: a.applyTextNormalization,
      outputFormat, requestId: receipt.requestId, characterCost: receipt.characterCost,
      processingTimeMs: receipt.processingTimeMs, filename: receipt.filename, sizeBytes: bytes.length,
      projectId: job.projectId, groupId: job.id, takeNumber: s.takes.length + 1,
      alignment: receipt.alignment ?? null, normalizedAlignment: receipt.normalizedAlignment ?? null,
      languageCode: a.languageCode, cloneStrength: a.cloneStrength,
      pronunciationDictionaryLocators: a.pronunciationDictionaryLocators
    },
    audioBlob
  };
  const take: Take = {
    ...snapshotVoice(a, a.voiceName), id: receipt.id, text: a.text, outputFormat,
    requestId: receipt.requestId, cost: receipt.characterCost,
    savedAt: a.at, approved: false, trimStart: 0, trimEnd: 0, canStitch: a.canStitch,
    check: checkEnding(a.text, receipt.alignment)
  };
  // Keep the user's existing pick until they explicitly accept an alternative.
  const next = replaceSegment(job, index, {
    ...s, attempts: s.attempts.slice(0, -1), takes: [...s.takes, take],
    selected: s.selected ?? (s.text === a.text ? s.takes.length : null)
  });
  return { job: { ...next, generationIds: [...job.generationIds, take.id] }, result };
}

export type PendingSave = ReturnType<typeof receivedTake>;

type QueueOptions = {
  settings: LongformSettings; voiceName: string; cap: number; scope: Scope; creditLimit?: number;
  approvedRetry?: boolean; stopped: () => boolean;
  save: Save; send: typeof generateSpeechWorkbench;
  received: (pending: PendingSave | null) => void;
  progress: (index: number) => void;
  rateLimited: (until: number) => void;
  beforeSubmit: () => Promise<void>;
};

export function retryUntil(job: LongformJob) {
  return Math.max(0, ...job.segments.flatMap(s => s.attempts.map(a => a.retryAt)));
}

// Call under an exclusive Web Lock where available. The IDB revision check
// before *each* network call is essential even on browsers without Web Locks.
export async function runLongform(job: LongformJob, options: QueueOptions) {
  const { scope, cap, settings, save } = options;
  const { indexes, credits } = planLongform(job, settings, scope, cap);
  if (!indexes.length) throw Error('No eligible segments within the input cap.');
  checkCredits(options.creditLimit, credits);
  let spent = 0;
  for (const index of indexes) {
    if (options.stopped()) break;
    const s = job.segments[index];
    const estimate = estimateCredits(s.text, settings.modelId, settings.model);
    checkCredits(options.creditLimit, estimate, spent);
    const prior = unresolved(s);
    if (prior && !(scope === index && options.approvedRetry)) throw Error('Review the previous request first.');
    if (retryUntil(job) > Date.now()) throw Error('Wait for the rate limit before submitting again.');
    if (job.segments.reduce((n, x) => n + x.attempts.length, 0) >= MAX_TAKES) throw Error('Too many failed attempts.');
    await options.beforeSubmit();
    if (options.stopped()) break;
    const now = Date.now();
    const req = buildRequest(job, index, settings, now);
    const snapshot = snapshotVoice(req, options.voiceName);
    const attempt: Attempt = {
      ...snapshot, at: now, state: 'submitted', text: req.text,
      requestId: null, cost: null, retryAt: 0, resolved: false, message: ''
    };
    const attempts = prior ? updateAttempt(s, { resolved: true }).attempts : s.attempts;
    options.progress(index);
    job = await save(replaceSegment({ ...job, baseline: job.baseline ?? snapshot }, index,
      { ...s, attempts: [...attempts, attempt] }));
    if (options.stopped()) {
      job = await save(replaceSegment(job, index, s));
      break;
    }
    const current = job.segments[index];
    let response: Awaited<ReturnType<typeof generateSpeechWorkbench>>;
    try {
      response = await options.send(req);
    } catch {
      const message = 'Connection interrupted. The last request may have been billed.';
      await save(replaceSegment(job, index, updateAttempt(current, { state: 'unknown', message })));
      throw Error(message);
    }
    if (!response.ok) {
      const retryAt = response.retryAfterMs != null || response.status === 429
        ? Date.now() + Math.max(1000, response.retryAfterMs ?? 60_000) : 0;
      if (retryAt) options.rateLimited(retryAt);
      const failure = updateAttempt(current, {
        state: response.uncertain || (response.status ?? 0) >= 500 ? 'unknown' : 'rejected',
        message: response.error.slice(0, 512), retryAt, requestId: response.requestId, cost: response.characterCost
      });
      await save(replaceSegment(job, index, failure));
      throw Error(response.error);
    }

    const data = response.value;
    const pending = receivedTake(job, index, data);
    spent += data.characterCost ?? estimate ?? 0;
    options.received(pending);
    try {
      job = await save(pending.job, pending.result);
    } catch {
      // Preserve the receipt if space for metadata remains. Keep the actual
      // bytes in the tab for an immediate download or a free local retry.
      const received = updateAttempt(current, {
        state: 'received', requestId: data.requestId, cost: data.characterCost,
        message: 'Audio received but not saved.'
      });
      const receipt = await save(replaceSegment(job, index, received)).catch(() => undefined);
      if (receipt) options.received({ ...pending, job: { ...pending.job, revision: receipt.revision } });
      throw Error('Audio received but not saved. Download it before closing this tab.');
    }
    options.received(null);
    if (job.segments[index].takes.at(-1)?.check === 'short') {
      throw Error('Possible missing ending. Listen before continuing. Nothing was retried.');
    }
  }
  return job;
}
