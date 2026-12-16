'use server';

import { z } from 'zod';

import { getApiKey } from '@/lib/server/api-key';
import { providerFetch } from '@/lib/server/provider-fetch';
import { Err, Ok, Result } from '@/types';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/);
const lookupSchema = z.object({
  requestId: id.nullish(),
  text: z.string().min(1),
  voiceId: id,
  modelId: id,
  submittedAt: z.number().int().positive(),
});

const itemSchema = z.object({
  history_item_id: id,
  request_id: id.nullish(),
  source: z.string().nullish(),
  text: z.string().nullish(),
  voice_id: z.string().nullish(),
  model_id: z.string().nullish(),
  date_unix: z.number().int().positive(),
  content_type: z.string().nullish(),
  output_format: id.nullish(),
});

export type HistoryLookup = z.infer<typeof lookupSchema>;
export type RecoveredHistory = {
  audioBase64: string;
  requestId: string | null;
  historyItemId: string;
  matchedBy: 'requestId' | 'metadata';
  createdAt: number;
  contentType: string;
  sizeBytes: number;
  filename: string;
  outputFormat: string | null;
};

const extensions = new Map([
  ['audio/mpeg', 'mp3'], ['audio/mp3', 'mp3'], ['audio/wav', 'wav'], ['audio/x-wav', 'wav'],
  ['audio/ogg', 'ogg'], ['audio/opus', 'opus'], ['audio/flac', 'flac'], ['audio/aac', 'aac'],
  ['audio/pcm', 'pcm'], ['audio/l16', 'pcm'], ['audio/basic', 'ulaw'],
]);

function historyError(status: number) {
  if (status === 401 || status === 403) {
    return Err('Check the API key and grant History read permission only if you want to import audio.');
  }
  if (status === 429) return Err('History rate limit reached. Wait before checking again.');
  return Err('Provider history is unavailable. No new audio was requested.');
}

// User-initiated read only. Never send script text as a query or return unrelated history.
export async function recoverHistory(lookup: HistoryLookup): Promise<Result<RecoveredHistory>> {
  const parsed = lookupSchema.safeParse(lookup);
  if (!parsed.success) return Err('The saved request has incomplete or invalid search details.');
  const key = await getApiKey();
  if (!key.ok) return key;
  if (!key.value) return Err('Set your ElevenLabs API key to read your provider history.');
  const { requestId, text, voiceId, modelId, submittedAt } = parsed.data;
  const headers = { 'xi-api-key': key.value };
  const history = 'https://api.elevenlabs.io/v1/history';
  try {
    const list = await providerFetch(`${history}?page_size=30&sort_direction=desc`, { headers });
    if (!list.ok) return historyError(list.status);
    const { history: items } = z.object({ history: z.array(z.unknown()).max(30) }).parse(await list.json());

    const matches = items.flatMap((entry) => {
      const row = itemSchema.safeParse(entry);
      if (!row.success) return [];
      const item = row.data;
      // A known request ID must match exactly. Never silently fall back to another take.
      if (requestId) return item.request_id === requestId ? [item] : [];
      const elapsed = item.date_unix * 1000 - submittedAt;
      if (elapsed < -5_000 || elapsed > 300_000) return [];
      return item.source === 'TTS' && item.text === text && item.voice_id === voiceId &&
        item.model_id === modelId ? [item] : [];
    });

    if (matches.length === 0) return Err('No matching result among the latest 30 provider items.');
    if (matches.length !== 1) return Err('Multiple possible takes. Review your ElevenLabs history manually.');

    const item = matches[0];
    const audio = await providerFetch(`${history}/${item.history_item_id}/audio`, { headers });
    if (!audio.ok) return historyError(audio.status);

    const type = audio.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const contentType = !type || type === 'application/octet-stream'
      ? item.content_type?.split(';')[0].trim().toLowerCase() : type;
    const ext = contentType && extensions.get(contentType);
    if (!contentType || !ext) return Err('The history item did not return a supported audio format.');

    const buffer = Buffer.from(await audio.arrayBuffer());
    if (!buffer.byteLength) return Err('This history item contains no audio.');
    return Ok<RecoveredHistory>({
      audioBase64: buffer.toString('base64'),
      requestId: item.request_id ?? null,
      historyItemId: item.history_item_id,
      matchedBy: requestId ? 'requestId' : 'metadata',
      createdAt: item.date_unix * 1000,
      filename: `recovered-${item.history_item_id}.${ext}`,
      contentType,
      sizeBytes: buffer.byteLength,
      outputFormat: item.output_format ?? null,
    });
  } catch {
    return Err('Could not read the provider history. No new audio was requested.');
  }
}
