'use server';

import { parseModels, type ElevenLabsModel } from '@/lib/models';
import { getApiKey } from '@/lib/server/api-key';
import { providerFetch } from '@/lib/server/provider-fetch';
import { Err, Ok, type Result } from '@/types';

export type { ElevenLabsModel } from '@/lib/models';

export async function getModels(): Promise<Result<ElevenLabsModel[]>> {
  const key = await getApiKey();
  if (!key.ok || !key.value) return Err('Connect your ElevenLabs API key to discover available models.');
  try {
    const response = await providerFetch('https://api.elevenlabs.io/v1/models', {
      headers: { 'xi-api-key': key.value },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return Err(`ElevenLabs model discovery failed (HTTP ${response.status}).`);
    const models = parseModels(await response.json());
    if (!models.length) return Err('ElevenLabs returned no readable models for this key.');
    return Ok(models);
  } catch {
    return Err('Unable to load models from ElevenLabs. Check your connection.');
  }
}
