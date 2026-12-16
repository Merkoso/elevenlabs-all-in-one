import 'server-only';

import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';

import { getApiKey } from '@/lib/server/api-key';
import { providerFetch } from '@/lib/server/provider-fetch';
import { Err, Ok, Result } from '@/types';

export async function getElevenLabsClient(): Promise<Result<ElevenLabsClient>> {
  const key = await getApiKey();
  if (!key.ok) return key;
  if (!key.value) return Err('API key is missing. Please set your API key in the app.');
  try {
    return Ok(new ElevenLabsClient({
      apiKey: key.value,
      maxRetries: 0,
      timeoutInSeconds: 240,
      logging: { silent: true },
      fetch: providerFetch,
    }));
  } catch {
    return Err('Failed to initialize the ElevenLabs client.');
  }
}

// SDK messages can include request bodies or authentication headers.
export function handleError(error: unknown, context: string): Result<never> {
  const status = error && typeof error === 'object' && 'statusCode' in error ? error.statusCode : null;
  const code = typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : null;
  if (code === 401) return Err('ElevenLabs rejected the API key (401).');
  if (code === 403) return Err('ElevenLabs denied access (403). Check your key permissions.');
  if (code === 429) return Err('ElevenLabs rate limit (429). Wait before trying again.');
  return Err(`ElevenLabs ${context} failed${code ? ` (${code})` : ''}. Check your account before repeating a paid request.`);
}

export async function streamToBase64(audioStream: ReadableStream<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = [];
  const reader = audioStream.getReader();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const totalLength = chunks.reduce((acc, chunk) => acc + chunk.length, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }

  return Buffer.from(combined).toString('base64');
}
