import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

import type { ProviderRequest } from './model-requests';
import type { CharacterAlignment } from './models';

type Receipt = { requestId: string | null; characterCost: number | null };
export type GeneratedAudio = Receipt & {
  id: string;
  filename: string;
  audioBase64: string;
  processingTimeMs: number;
  sizeBytes: number;
  alignment: CharacterAlignment | null;
  normalizedAlignment: CharacterAlignment | null;
};
type Failure = Receipt & {
  ok: false;
  error: string;
  retryAfterMs: number | null;
  status: number | null;
  uncertain: boolean;
};
export type GenerationResult = { ok: true; value: GeneratedAudio } | Failure;

function receipt(response?: Response): Receipt {
  const cost = response?.headers.get('character-cost')?.trim();
  return {
    requestId: response?.headers.get('request-id') || response?.headers.get('x-request-id') || null,
    characterCost: cost && /^\d+(?:\.\d+)?$/.test(cost) && Number.isFinite(Number(cost)) ? Number(cost) : null,
  };
}

export function generationFailure(error: string, response?: Response, uncertain = false, retryAfterMs: number | null = null): Failure {
  return {
    ok: false, error, status: response?.status ?? null,
    uncertain, retryAfterMs, ...receipt(response),
  };
}

export function retryDelay(raw: string | null, now: number): number | null {
  if (!raw?.trim()) return null;
  if (/^\d+$/.test(raw.trim())) {
    const ms = Number(raw) * 1000;
    return Number.isSafeInteger(ms) ? ms : null;
  }
  if (!raw.includes('GMT')) return null;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? Math.max(0, time - now) : null;
}

function providerMessage(status: number) {
  switch (status) {
    case 401: return 'Check your ElevenLabs API key.';
    case 403: return 'Check key permissions, model access, voice access and output format requirements.';
    case 404: return 'Check the selected voice, model and dictionary IDs.';
    case 429: return 'Rate limit reached. Wait before submitting another request.';
    case 400:
    case 422: return 'Check the voice, model, input, settings, dictionary and any stitching IDs.';
    default: return 'Generation did not complete. Check provider history before submitting again.';
  }
}

const alignmentSchema = z.object({
  characters: z.array(z.string()).min(1),
  character_start_times_seconds: z.array(z.number().finite().nonnegative()),
  character_end_times_seconds: z.array(z.number().finite().nonnegative()),
});
function alignment(value: unknown): CharacterAlignment | null {
  const parsed = alignmentSchema.safeParse(value);
  if (!parsed.success) return null;
  const { characters: chars, character_start_times_seconds: starts, character_end_times_seconds: ends } = parsed.data;
  if (starts.length !== chars.length || ends.length !== chars.length ||
      starts.some((s, i) => ends[i] < s || (i > 0 && s < starts[i - 1]))) return null;
  return parsed.data;
}

// Invalid or missing alignment must never discard audio that was already paid for.
async function readAudio(response: Response, withTimestamps: boolean) {
  if (!withTimestamps) {
    const mime = response.headers.get('content-type')?.split(';')[0];
    if (mime && !mime.startsWith('audio/') && mime !== 'application/octet-stream') throw Error();
    const data = Buffer.from(await response.arrayBuffer());
    if (!data.byteLength) throw Error();
    return { audioBase64: data.toString('base64'), sizeBytes: data.byteLength, alignment: null, normalizedAlignment: null };
  }
  const data = await response.json();
  if (typeof data?.audio_base64 !== 'string') throw Error();
  const audio = Buffer.from(data.audio_base64, 'base64');
  if (!audio.byteLength || audio.toString('base64') !== data.audio_base64) throw Error();
  return {
    audioBase64: data.audio_base64 as string, sizeBytes: audio.byteLength,
    alignment: alignment(data.alignment), normalizedAlignment: alignment(data.normalized_alignment),
  };
}

// A best-effort per-process guard. No prompts, keys, audio or results are cached.
// The browser's journal and Web Locks cover reloads and other tabs.
const active = new Map<string, Set<string>>();
const pausedUntil = new Map<string, number>();
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

function pause(account: string, ms: number) {
  const until = Math.max(pausedUntil.get(account) ?? 0, Date.now() + ms);
  pausedUntil.set(account, until);
  const expire = () => {
    if (pausedUntil.get(account) !== until) return;
    if (until <= Date.now()) pausedUntil.delete(account);
    else setTimeout(expire, Math.min(2147483647, until - Date.now())).unref();
  };
  expire();
}

/** Exactly one fetch per accepted submission. Never replay a billable POST. */
export async function sendGeneration(
  key: string | null,
  build: () => ProviderRequest,
  send: typeof fetch,
): Promise<GenerationResult> {
  if (!key) return generationFailure('Connect your ElevenLabs API key before generating.');
  const account = digest(key);
  const wait = (pausedUntil.get(account) ?? 0) - Date.now();
  if (wait > 0) return generationFailure('Wait for the ElevenLabs rate limit to reset.', undefined, false, wait);

  let request: ProviderRequest;
  try {
    request = build();
  } catch (error) {
    if (error instanceof z.ZodError) {
      const first = error.issues[0];
      const message = first.code === 'custom' ? first.message : 'Check ' + (first.path.join('.') || 'request fields') + '.';
      return generationFailure(message);
    }
    return generationFailure('Invalid generation input. Check your selected file and settings.');
  }

  const pending = active.get(account) ?? new Set<string>();
  const { body, url, format, withTimestamps } = request;
  // Multipart uploads never run concurrently for a given key.
  const signature = typeof body === 'string' ? digest(url.href + body) : 'upload';
  if (pending.has(signature) || pending.size >= 2) {
    return generationFailure('A request is already in progress. Wait for it to finish.');
  }
  pending.add(signature);
  active.set(account, pending);
  const start = performance.now();
  let response: Response | undefined;
  try {
    response = await send(url, {
      method: 'POST',
      headers: { 'xi-api-key': key, ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}) },
      body, cache: 'no-store', redirect: 'error', credentials: 'omit',
      signal: AbortSignal.timeout(180000),
    });
    if (!response.ok) {
      const status = response.status;
      const delay = retryDelay(response.headers.get('retry-after'), Date.now()) ?? (status === 429 ? 1000 : null);
      if (delay) pause(account, delay);
      // The response body can contain user input. Do not log or forward it.
      await response.body?.cancel().catch(() => undefined);
      const uncertain = status >= 500 || status === 408 || (receipt(response).characterCost ?? 0) > 0;
      return generationFailure(`ElevenLabs (HTTP ${status}). ${providerMessage(status)}`, response, uncertain, delay);
    }
    const audio = await readAudio(response, withTimestamps);
    const id = randomUUID();
    return {
      ok: true,
      value: {
        ...receipt(response), ...audio, id,
        filename: id + '.' + format.split('_')[0],
        processingTimeMs: Math.round(performance.now() - start),
      },
    };
  } catch {
    return generationFailure('Generation interrupted or unusable response. Check provider history before retrying.', response, true);
  } finally {
    pending.delete(signature);
    if (!pending.size) active.delete(account);
  }
}
