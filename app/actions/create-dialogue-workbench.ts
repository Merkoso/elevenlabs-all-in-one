'use server';

import { generateAudio } from '@/lib/model-actions';
import { buildDialogueRequest, type DialogueWorkbenchRequest } from '@/lib/model-requests';
import type { GeneratedAudio, GenerationResult } from '@/lib/model-transport';

export type { DialogueWorkbenchRequest } from '@/lib/model-requests';
export type DialogueLineInput = DialogueWorkbenchRequest['inputs'][number];
export type DialogueWorkbenchResponse = GeneratedAudio;

export async function createDialogueWorkbench(request: DialogueWorkbenchRequest): Promise<GenerationResult> {
  return generateAudio(() => buildDialogueRequest(request), request?.expectedRevision);
}
