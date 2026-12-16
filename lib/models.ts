import { z } from 'zod';

export type CharacterAlignment = {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
};

export const TTS_MODELS = {
  V3: 'eleven_v3',
  V4: 'eleven_v4',
  V4_TURBO: 'eleven_v4_turbo',
  MULTILINGUAL: 'eleven_multilingual_v2',
  FLASH: 'eleven_flash_v2_5',
} as const;

// Only copy fields the UI uses. Avoid SDKs that discard new /v1/models fields.
// https://elevenlabs.io/docs/api-reference/models/list
export const modelSchema = z.object({
  model_id: z.string().min(1),
  name: z.string(),
  description: z.string().optional(),
  can_do_text_to_speech: z.boolean().optional(),
  can_do_voice_conversion: z.boolean().optional(),
  can_use_style: z.boolean().optional(),
  can_use_speaker_boost: z.boolean().optional(),
  serves_pro_voices: z.boolean().optional(),
  requires_alpha_access: z.boolean().optional(),
  maximum_text_length_per_request: z.number().int().positive().optional(),
  max_characters_per_request: z.number().int().positive().optional(),
  model_rates: z.object({
    character_cost_multiplier: z.number().finite().nonnegative(),
    cost_discount_multiplier: z.number().finite().nonnegative().optional(),
  }).optional(),
  languages: z.array(z.object({ language_id: z.string(), name: z.string() })).optional(),
});
export type ElevenLabsModel = z.infer<typeof modelSchema>;

export function parseModels(data: unknown): ElevenLabsModel[] {
  if (!Array.isArray(data)) return [];
  const models: ElevenLabsModel[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') continue;
    const parsed = modelSchema.safeParse({
      ...raw,
      name: raw.name || raw.model_id,
      maximum_text_length_per_request: raw.maximum_text_length_per_request > 0
        ? raw.maximum_text_length_per_request : undefined,
      // Do not infer a current limit from deprecated free/subscribed fields.
      max_characters_per_request: undefined,
      languages: raw.languages ?? undefined,
      model_rates: raw.model_rates ?? undefined,
    });
    if (parsed.success) models.push(parsed.data);
  }
  return models;
}

// https://elevenlabs.io/docs/api-reference/text-to-speech/convert.md
export const DEFAULT_OUTPUT_FORMAT = 'mp3_44100_128';
export const OUTPUT_FORMATS = [
  DEFAULT_OUTPUT_FORMAT, 'mp3_44100_192', 'mp3_44100_96', 'mp3_44100_64', 'mp3_44100_32',
  'mp3_24000_48', 'mp3_22050_32',
  'wav_8000', 'wav_16000', 'wav_22050', 'wav_24000', 'wav_32000', 'wav_44100', 'wav_48000',
  'pcm_8000', 'pcm_16000', 'pcm_22050', 'pcm_24000', 'pcm_32000', 'pcm_44100', 'pcm_48000',
  'opus_48000_32', 'opus_48000_64', 'opus_48000_96', 'opus_48000_128', 'opus_48000_192',
  'ulaw_8000', 'alaw_8000',
] as const;

// Reliability recommendation across all dialogue lines, independent of the TTS limit.
// https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert
export const DIALOGUE_SAFE_CHARACTERS = 2_000;
export const DIALOGUE_MAX_VOICES = 10;
export const STITCH_MAX_AGE_MS = 2 * 60 * 60 * 1000;

type ModelDefinition = {
  name: string;
  type: 'tts' | 'sts' | 'realtime';
  limit?: number;
  rate?: number;
  dialogue?: boolean;
  style?: boolean;
  speakerBoost?: boolean;
  needsDiscovery?: boolean;
};

// API limits, not the web playground's. The account response takes precedence.
// https://elevenlabs.io/docs/overview/models
// https://elevenlabs.io/docs/changelog/2026/11/23 documents both v4 variants for TTS.
// https://elevenlabs.io/pricing lists standard API credits, excluding voice surcharges.
const registry = new Map<string, ModelDefinition>([
  [TTS_MODELS.V3, { name: 'Eleven v3', type: 'tts', limit: 5000, rate: 1, dialogue: true }],
  [TTS_MODELS.V4, { name: 'Eleven v4', type: 'tts', limit: 100000, rate: 1, dialogue: true }],
  [TTS_MODELS.V4_TURBO, { name: 'Eleven v4 Turbo', type: 'tts', limit: 100000, needsDiscovery: true }],
  [TTS_MODELS.MULTILINGUAL, { name: 'Eleven Multilingual v2', type: 'tts', limit: 10000, rate: 1, style: true, speakerBoost: true }],
  [TTS_MODELS.FLASH, { name: 'Eleven Flash v2.5', type: 'tts', limit: 40000, rate: 0.5 }],
  ['eleven_flash_v2', { name: 'Eleven Flash v2', type: 'tts', limit: 30000, rate: 0.5 }],
  ['eleven_turbo_v2_5', { name: 'Eleven Turbo v2.5', type: 'tts', limit: 40000, rate: 0.5 }],
  ['eleven_turbo_v2', { name: 'Eleven Turbo v2', type: 'tts', limit: 30000, rate: 0.5 }],
  ['eleven_multilingual_v1', { name: 'Eleven Multilingual v1', type: 'tts', limit: 10000, needsDiscovery: true }],
  ['eleven_monolingual_v1', { name: 'Eleven Monolingual v1', type: 'tts', needsDiscovery: true }],
  ['eleven_v3_conversational', { name: 'Eleven v3 Conversational', type: 'realtime' }],
  ['eleven_multilingual_sts_v2', { name: 'Eleven Multilingual STS v2', type: 'sts', style: true, speakerBoost: true }],
  ['eleven_english_sts_v2', { name: 'Eleven English STS v2', type: 'sts', style: true, speakerBoost: true }],
  ['eleven_voice_changer_v2', { name: 'Voice Changer v2', type: 'sts' }],
]);

export const DEFAULT_MODELS: ElevenLabsModel[] = Array.from(registry)
  .filter(([, m]) => !m.needsDiscovery && m.type !== 'realtime')
  .map(([model_id, m]) => ({
    model_id,
    name: m.name,
    can_do_text_to_speech: m.type === 'tts',
    can_do_voice_conversion: m.type === 'sts',
    can_use_style: m.style ?? false,
    can_use_speaker_boost: m.speakerBoost ?? false,
  }));

export function getModelCapabilities(modelId: string, model?: ElevenLabsModel) {
  const local = registry.get(modelId);
  const remote = model?.model_id === modelId ? model : undefined;
  const isV4 = modelId === TTS_MODELS.V4 || modelId === TTS_MODELS.V4_TURBO;
  const isV3 = modelId === TTS_MODELS.V3;
  const tts = local?.type === 'tts' && (remote ? remote.can_do_text_to_speech === true : !local.needsDiscovery);
  const sts = local?.type === 'sts' && (!remote || remote.can_do_voice_conversion === true);
  const dialogue = tts && local?.dialogue === true;
  const limit = remote?.maximum_text_length_per_request ?? remote?.max_characters_per_request;
  const maxCharacters = tts ? (limit && limit > 0 ? limit : local?.limit ?? null) : null;
  const rates = remote?.model_rates;
  const voiceSettings = tts || (sts && modelId !== 'eleven_voice_changer_v2');
  return {
    known: Boolean(local),
    realtimeOnly: local?.type === 'realtime',
    needsDiscovery: Boolean(local?.needsDiscovery),
    tts, dialogue, sts,
    maxCharacters,
    maxDialogueCharacters: Math.min(maxCharacters ?? Infinity, DIALOGUE_SAFE_CHARACTERS),
    limitSource: limit && limit > 0 ? 'provider' : maxCharacters ? 'documentation' : 'unknown',
    creditsPerCharacter: !tts ? null : rates
      ? rates.character_cost_multiplier * (rates.cost_discount_multiplier ?? 1)
      : local?.rate ?? null,
    alignment: tts,
    continuity: tts,
    stitching: tts && !isV3 && modelId !== TTS_MODELS.V4_TURBO,
    dictionaries: tts,
    phonemes: !tts ? null : isV4 ? 'multilingual' : isV3 || modelId === 'eleven_flash_v2' ? 'en' : null,
    stability: voiceSettings,
    stabilityStep: isV3 ? 0.5 : 0.01,
    similarity: voiceSettings,
    dialogueSimilarity: dialogue && isV4,
    cloneStrength: tts && isV4 && remote?.serves_pro_voices !== false,
    style: voiceSettings && !isV4 && (remote?.can_use_style ?? local?.style ?? false),
    speed: tts && !isV3 && !isV4,
    speakerBoost: voiceSettings && !isV4 && !isV3 && (remote?.can_use_speaker_boost ?? local?.speakerBoost ?? false),
    seed: tts || sts,
    tags: tts && (isV3 || isV4),
    languageCode: tts && modelId !== TTS_MODELS.MULTILINGUAL,
    languages: remote?.languages ?? [],
    outputFormats: (tts || sts ? OUTPUT_FORMATS : []) as readonly string[],
  };
}

export function characterCount(text: string): number {
  return Array.from(text).length;
}

// Estimate a request independently. Billing may round per request. A missing rate
// is unknown, never zero. A reported character-cost remains authoritative.
export function estimateCredits(text: string, modelId: string, model?: ElevenLabsModel): number | null {
  const rate = getModelCapabilities(modelId, model).creditsPerCharacter;
  return rate === null || !Number.isFinite(rate) || rate < 0 ? null : Math.ceil(characterCount(text) * rate);
}
