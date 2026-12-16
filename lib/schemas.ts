import { z } from 'zod';

import { dialogueInputSchema, dialogueRequestSchema, speechRequestSchema } from './model-requests';
import { TTS_MODELS } from './models';

export { TTS_MODELS };

export const STT_MODELS = {
  SCRIBE_V1: 'scribe_v1',
  SCRIBE_V1_EXPERIMENTAL: 'scribe_v1_experimental',
} as const;

export const soundEffectSchema = z.object({
  text: z.string().min(1, 'Text is required').max(450, 'Text must be 450 characters or less'),
  durationSeconds: z.union([z.literal('auto'), z.number().min(0.5).max(22)]),
  promptInfluence: z
    .number()
    .min(0, 'Prompt influence must be between 0 and 1')
    .max(1, 'Prompt influence must be between 0 and 1'),
});

export type SoundEffectInput = z.infer<typeof soundEffectSchema>;

function withDefaultModel(input: unknown) {
  if (!input || typeof input !== 'object' || 'modelId' in input) return input;
  return { ...input, modelId: TTS_MODELS.V3 };
}

export const ttsSchema = z.preprocess(withDefaultModel, speechRequestSchema.safeExtend({
  stability: speechRequestSchema.shape.stability.unwrap().default(0.5),
  similarityBoost: speechRequestSchema.shape.similarityBoost.unwrap().default(0.75),
  style: speechRequestSchema.shape.style.unwrap().default(0.35),
  speed: speechRequestSchema.shape.speed.unwrap().default(1.0),
  useSpeakerBoost: speechRequestSchema.shape.useSpeakerBoost.unwrap().default(false),
}));

export type TtsInput = z.infer<typeof ttsSchema>;

export const musicSchema = z.object({
  prompt: z.string().min(1, 'Prompt is required').max(500, 'Prompt must be 500 characters or less'),
  musicLength: z.number().min(5000).max(300000), // 5 seconds to 5 minutes in milliseconds
  useCompositionPlan: z.boolean(),
});

export type MusicInput = z.infer<typeof musicSchema>;

export { dialogueInputSchema };

export const dialogueSchema = z.preprocess(withDefaultModel, dialogueRequestSchema);

export type DialogueInput = z.infer<typeof dialogueInputSchema>;
export type DialogueFormInput = z.infer<typeof dialogueSchema>;
