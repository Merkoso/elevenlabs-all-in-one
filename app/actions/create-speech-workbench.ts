'use server';

import { generateAudio } from '@/lib/model-actions';
import { buildSpeechRequest, type TtsWorkbenchRequest } from '@/lib/model-requests';
import type { GeneratedAudio, GenerationResult } from '@/lib/model-transport';

export type { TtsWorkbenchRequest } from '@/lib/model-requests';
export type TtsWorkbenchResponse = GeneratedAudio;

export async function generateSpeechWorkbench(request: TtsWorkbenchRequest): Promise<GenerationResult> {
  return generateAudio(() => buildSpeechRequest(request), request?.expectedRevision);
}
