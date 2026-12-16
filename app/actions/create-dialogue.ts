'use server';

import { createDialogueWorkbench, type DialogueWorkbenchRequest } from './create-dialogue-workbench';
import { TTS_MODELS } from '@/lib/models';

export type DialogueInput = DialogueWorkbenchRequest['inputs'][number];
export type CreateDialogueRequest = Pick<DialogueWorkbenchRequest, 'inputs' | 'seed' | 'model' | 'expectedRevision'> & { modelId?: string };

export async function createDialogue(request: CreateDialogueRequest) {
  const result = await createDialogueWorkbench({
    expectedRevision: request.expectedRevision, inputs: request.inputs, seed: request.seed, model: request.model,
    modelId: request.modelId ?? TTS_MODELS.V3,
  });
  if (!result.ok) return result;
  return {
    ok: true as const,
    value: { ...result.value, audioBase64: 'data:audio/mpeg;base64,' + result.value.audioBase64 },
  };
}
