import { z } from 'zod';

import {
  characterCount, DEFAULT_OUTPUT_FORMAT, DIALOGUE_MAX_VOICES, getModelCapabilities,
  modelSchema, OUTPUT_FORMATS,
} from './models';

const identifier = z.string().regex(/^[A-Za-z0-9_-]+$/, 'Use a valid ElevenLabs ID.');
const unit = z.number().min(0).max(1);
const text = z.string().refine(value => value.trim().length > 0, 'Text is required.');
const shared = z.object({
  expectedRevision: z.string().min(1).max(128).optional(),
  modelId: identifier,
  model: modelSchema.optional(),
  seed: z.number().int().min(0).max(4294967295).nullish(),
  outputFormat: z.enum(OUTPUT_FORMATS).default(DEFAULT_OUTPUT_FORMAT),
  stability: unit.optional(),
  similarityBoost: unit.optional(),
  enableLogging: z.boolean().optional(),
});
const voiceSettings = {
  style: unit.optional(),
  useSpeakerBoost: z.boolean().optional(),
};
const synthesis = shared.extend({
  languageCode: z.string().regex(/^[a-z]{2,3}$/, 'Use a two- or three-letter language code.').optional(),
  cloneStrength: unit.optional(),
  previousText: z.string().nullish(),
  nextText: z.string().nullish(),
  previousRequestIds: z.array(identifier).max(3).nullish(),
  nextRequestIds: z.array(identifier).max(3).nullish(),
  pronunciationDictionaryLocators: z.array(z.object({
    pronunciationDictionaryId: identifier,
    versionId: identifier,
  })).max(3).optional(),
  applyTextNormalization: z.enum(['auto', 'on', 'off']).optional(),
  withTimestamps: z.boolean().optional(),
});

export const dialogueInputSchema = z.object({ text, voiceId: identifier });

const tts = synthesis.extend({
  ...voiceSettings,
  voiceId: identifier,
  text,
  speed: z.number().min(0.7).max(1.2).optional(),
  applyLanguageTextNormalization: z.boolean().optional(),
});
const dialogue = synthesis.extend({
  inputs: z.array(dialogueInputSchema).min(1, 'Enter at least one dialogue line.'),
});
const sts = shared.extend({
  ...voiceSettings,
  voiceId: identifier,
  audioBase64: z.string().min(1),
  inputMimeType: z.string().optional(),
  removeBackgroundNoise: z.boolean().optional(),
});

type Input<S extends z.ZodTypeAny> = Omit<z.input<S>, 'outputFormat'> & { outputFormat?: string };
export type TtsWorkbenchRequest = Input<typeof tts>;
export type DialogueWorkbenchRequest = Input<typeof dialogue>;
export type StsWorkbenchRequest = Input<typeof sts>;

function validateModel(req: z.infer<typeof shared>, kind: 'tts' | 'dialogue' | 'sts', ctx: z.RefinementCtx) {
  const caps = getModelCapabilities(req.modelId, req.model);
  if (!caps[kind] || (req.model && req.model.model_id !== req.modelId)) {
    ctx.addIssue({ code: 'custom', path: ['modelId'], message: 'Select a supported, available model for this operation.' });
  }
  return caps;
}

function validateSpeech(req: z.infer<typeof synthesis>, kind: 'tts' | 'dialogue', ctx: z.RefinementCtx) {
  const caps = validateModel(req, kind, ctx);
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (req.languageCode && (!caps.languageCode || (caps.languages.length &&
    !caps.languages.some(l => l.language_id === req.languageCode)))) {
    issue('This model does not support the selected language code.');
  }
  if (req.cloneStrength != null && !caps.cloneStrength) {
    issue('Clone strength requires a professional voice fine-tuned for the selected v4 model.');
  }
  if (req.withTimestamps && !caps.alignment) issue('Timestamps are unavailable for this model.');
  if (req.pronunciationDictionaryLocators?.length && !caps.dictionaries) issue('Dictionaries are unavailable for this model.');
  if (req.previousRequestIds?.length || req.nextRequestIds?.length) {
    if (!caps.stitching || req.enableLogging === false) {
      issue('Request stitching requires a compatible model and provider history.');
    }
  }
  const context = [req.previousText, req.nextText];
  if (!caps.continuity && context.some(Boolean)) issue('Context is unavailable for this model.');
  if (kind === 'dialogue' && context.some(value => value && characterCount(value) > 100)) {
    issue('Use up to 100 characters of context on each side of a dialogue.');
  }
  return caps;
}

export const speechRequestSchema = tts.superRefine((req, ctx) => {
  const caps = validateSpeech(req, 'tts', ctx);
  if (caps.maxCharacters == null || characterCount(req.text) > caps.maxCharacters) {
    ctx.addIssue({ code: 'custom', path: ['text'], message: caps.maxCharacters == null
      ? 'No confirmed text limit. Refresh available models.'
      : `This model accepts up to ${caps.maxCharacters} characters per request. Split the text first.` });
  }
  if (req.applyLanguageTextNormalization && req.languageCode !== 'ja') {
    ctx.addIssue({ code: 'custom', message: 'Language text normalization requires Japanese.' });
  }
});

export const dialogueRequestSchema = dialogue.superRefine((req, ctx) => {
  const caps = validateSpeech(req, 'dialogue', ctx);
  const count = req.inputs.reduce((sum, line) => sum + characterCount(line.text), 0);
  if (count > caps.maxDialogueCharacters) {
    ctx.addIssue({ code: 'custom', path: ['inputs'],
      message: `Split this dialogue into requests of at most ${caps.maxDialogueCharacters} characters to reduce truncation risk.` });
  }
  if (new Set(req.inputs.map(i => i.voiceId)).size > DIALOGUE_MAX_VOICES) {
    ctx.addIssue({ code: 'custom', path: ['inputs'], message: 'Use up to 10 different voices per dialogue.' });
  }
});

const stsRequestSchema = sts.superRefine((req, ctx) => { validateModel(req, 'sts', ctx); });

export type ProviderRequest = {
  url: URL;
  body: string | FormData;
  withTimestamps: boolean;
  format: string;
};

function endpoint(path: string, req: z.infer<typeof shared> & { withTimestamps?: boolean }) {
  const url = new URL('https://api.elevenlabs.io/v1/' + path + (req.withTimestamps ? '/with-timestamps' : ''));
  url.searchParams.set('output_format', req.outputFormat);
  if (req.enableLogging !== undefined) url.searchParams.set('enable_logging', String(req.enableLogging));
  return { url, withTimestamps: req.withTimestamps ?? false, format: req.outputFormat };
}

type VoiceRequest = z.infer<typeof tts> | z.infer<typeof sts>;
function voiceSettingsFor(req: VoiceRequest) {
  const caps = getModelCapabilities(req.modelId, req.model);
  const settings = {
    stability: caps.stability ? req.stability : undefined,
    similarity_boost: caps.similarity ? req.similarityBoost : undefined,
    style: caps.style ? req.style : undefined,
    speed: caps.speed && 'speed' in req ? req.speed : undefined,
    use_speaker_boost: caps.speakerBoost ? req.useSpeakerBoost : undefined,
    clone_strength: caps.cloneStrength && 'cloneStrength' in req ? req.cloneStrength : undefined,
  };
  return Object.values(settings).some(value => value !== undefined) ? settings : undefined;
}

function contextFields(req: z.infer<typeof synthesis>, isDialogue: boolean) {
  const previous = req.previousRequestIds?.length ? req.previousRequestIds : undefined;
  const next = req.nextRequestIds?.length ? req.nextRequestIds : undefined;
  return {
    model_id: req.modelId,
    seed: req.seed ?? undefined,
    language_code: req.languageCode,
    apply_text_normalization: req.applyTextNormalization,
    previous_request_ids: previous,
    next_request_ids: next,
    previous_text: previous ? undefined : req.previousText || undefined,
    [isDialogue ? 'future_text' : 'next_text']: next ? undefined : req.nextText || undefined,
    pronunciation_dictionary_locators: req.pronunciationDictionaryLocators?.map(locator => ({
      pronunciation_dictionary_id: locator.pronunciationDictionaryId,
      version_id: locator.versionId,
    })),
  };
}

export function buildSpeechRequest(input: TtsWorkbenchRequest): ProviderRequest {
  const req = speechRequestSchema.parse(input);
  return {
    ...endpoint('text-to-speech/' + req.voiceId, req),
    body: JSON.stringify({
      ...contextFields(req, false),
      text: req.text,
      voice_settings: voiceSettingsFor(req),
      apply_language_text_normalization: req.applyLanguageTextNormalization,
    }),
  };
}

export function buildDialogueRequest(input: DialogueWorkbenchRequest): ProviderRequest {
  const req = dialogueRequestSchema.parse(input);
  const caps = getModelCapabilities(req.modelId, req.model);
  const settings = {
    stability: req.stability,
    similarity: caps.dialogueSimilarity ? req.similarityBoost : undefined,
    clone_strength: req.cloneStrength,
  };
  return {
    ...endpoint('text-to-dialogue', req),
    body: JSON.stringify({
      ...contextFields(req, true),
      inputs: req.inputs.map(({ voiceId, text }) => ({ text, voice_id: voiceId })),
      settings: Object.values(settings).some(value => value != null) ? settings : undefined,
    }),
  };
}

const inputExtensions = new Map([
  ['audio/mpeg', 'mp3'], ['audio/mp3', 'mp3'], ['audio/wav', 'wav'], ['audio/x-wav', 'wav'],
  ['audio/webm', 'webm'], ['audio/mp4', 'm4a'], ['audio/x-m4a', 'm4a'], ['audio/aac', 'aac'],
  ['audio/ogg', 'ogg'], ['audio/opus', 'opus'], ['audio/flac', 'flac'],
]);

export function buildStsRequest(input: StsWorkbenchRequest): ProviderRequest {
  const req = stsRequestSchema.parse(input);
  const data = Buffer.from(req.audioBase64, 'base64');
  if (!data.byteLength || data.toString('base64') !== req.audioBase64) throw new Error('Invalid audio.');
  const mime = req.inputMimeType?.split(';')[0].trim().toLowerCase() ?? '';
  const ext = inputExtensions.get(mime);
  const body = new FormData();
  body.append('audio', new Blob([data], { type: ext ? mime : 'application/octet-stream' }), 'source.' + (ext ?? 'bin'));
  body.append('model_id', req.modelId);
  const settings = voiceSettingsFor(req);
  if (settings) body.append('voice_settings', JSON.stringify(settings));
  if (req.seed != null) body.append('seed', String(req.seed));
  if (req.removeBackgroundNoise != null) body.append('remove_background_noise', String(req.removeBackgroundNoise));
  return { ...endpoint('voice-changer/' + req.voiceId, req), body };
}
