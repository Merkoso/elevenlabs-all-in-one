'use server';

import type {
  GetVoicesResponse,
  EditVoiceResponseModel,
  DeleteVoiceResponseModel,
  Voice,
  VoiceSettings,
  AddVoiceIvcResponseModel,
  voices,
} from '@elevenlabs/elevenlabs-js/api';

import { getElevenLabsClient, handleError } from '@/app/actions/utils';
import { isMediaUpload } from '@/lib/upload';
import { Err, Ok, Result } from '@/types';

function validVoiceId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(value);
}

// The SDK also returns account metadata and sample details the workbench does not use.
function voiceSummary({ voiceId, name, category, labels, description, previewUrl, settings }: Voice): Voice {
  return { voiceId, name, category, labels, description, settings,
    previewUrl: previewUrl?.startsWith('https://') ? previewUrl : undefined };
}

export async function getVoices(): Promise<Result<GetVoicesResponse & { partial: boolean }>> {
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  const voices = new Map<string, Voice>();
  const tokens = new Set<string>();
  let nextPageToken: string | undefined;
  try {
    // v2 flags, not total_count, are authoritative. Page zero may include extra default voices.
    for (let page = 0; page < 10; page++) {
      const result = await clientResult.value.voices.search({ pageSize: 100, nextPageToken });
      for (const voice of result.voices) voices.set(voice.voiceId, voiceSummary(voice));
      if (!result.hasMore) return Ok({ voices: [...voices.values()], partial: false });
      nextPageToken = result.nextPageToken;
      if (!nextPageToken || tokens.has(nextPageToken)) break;
      tokens.add(nextPageToken);
    }
  } catch (error) {
    if (!voices.size) return handleError(error, 'voice retrieval');
  }
  return Ok({ voices: [...voices.values()], partial: true });
}

export async function getVoice(voiceId: string): Promise<Result<Voice>> {
  if (!validVoiceId(voiceId)) return Err('Invalid voice ID.');
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  try {
    const client = clientResult.value;
    const response = await client.voices.get(voiceId);

    if (!response) return Err('Voice not found.');
    return Ok(voiceSummary(response));
  } catch (error) {
    return handleError(error, 'voice retrieval');
  }
}

export async function addVoice(
  request: voices.ivc.BodyAddVoiceV1VoicesAddPost
): Promise<Result<AddVoiceIvcResponseModel>> {
  if (!Array.isArray(request?.files) || !request.files.length || !request.files.every(isMediaUpload)) {
    return Err('Select media uploads up to 60 MiB.');
  }
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  try {
    const client = clientResult.value;
    const response = await client.voices.ivc.create(request);

    return Ok(response);
  } catch (error) {
    return handleError(error, 'voice creation');
  }
}

export async function editVoice(
  voiceId: string,
  request: voices.BodyEditVoiceV1VoicesVoiceIdEditPost
): Promise<Result<EditVoiceResponseModel>> {
  if (!validVoiceId(voiceId)) return Err('Invalid voice ID.');
  if (request?.files !== undefined && (!Array.isArray(request.files) || !request.files.every(isMediaUpload))) {
    return Err('Select media uploads up to 60 MiB.');
  }
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  try {
    const client = clientResult.value;
    const response = await client.voices.update(voiceId, request);

    return Ok(response);
  } catch (error) {
    return handleError(error, 'voice edit');
  }
}

export async function deleteVoice(voiceId: string): Promise<Result<DeleteVoiceResponseModel>> {
  if (!validVoiceId(voiceId)) return Err('Invalid voice ID.');
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  try {
    const client = clientResult.value;
    const response = await client.voices.delete(voiceId);
    return Ok(response);
  } catch (error) {
    return handleError(error, 'voice deletion');
  }
}

export async function getDefaultVoiceSettings(): Promise<Result<VoiceSettings>> {
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  try {
    const client = clientResult.value;
    const response = await client.voices.settings.getDefault();
    return Ok(response);
  } catch (error) {
    return handleError(error, 'default voice settings retrieval');
  }
}
