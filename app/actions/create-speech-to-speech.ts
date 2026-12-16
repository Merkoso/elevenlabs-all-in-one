'use server';

import { generateAudio } from '@/lib/model-actions';
import { buildStsRequest, type StsWorkbenchRequest } from '@/lib/model-requests';
import type { GeneratedAudio, GenerationResult } from '@/lib/model-transport';

export type { StsWorkbenchRequest } from '@/lib/model-requests';
export type StsWorkbenchResponse = GeneratedAudio;

export async function generateSpeechToSpeech(request: StsWorkbenchRequest): Promise<GenerationResult> {
  return generateAudio(() => buildStsRequest(request), request?.expectedRevision);
}
