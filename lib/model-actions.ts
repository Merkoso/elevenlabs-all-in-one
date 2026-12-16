import 'server-only';

import type { ProviderRequest } from './model-requests';
import { generationFailure, sendGeneration } from './model-transport';
import { getApiKey, keyRevision } from './server/api-key';
import { providerFetch } from './server/provider-fetch';

export async function generateAudio(build: () => ProviderRequest, expectedRevision?: string) {
  if (expectedRevision !== undefined && expectedRevision !== await keyRevision()) {
    return generationFailure('Your ElevenLabs connection changed. Review the current account before generating.');
  }
  const key = await getApiKey();
  return sendGeneration(key.ok ? key.value : null, build, providerFetch);
}
