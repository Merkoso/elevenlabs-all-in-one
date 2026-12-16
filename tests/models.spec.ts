import { test, expect } from '@playwright/test';

import { buildDialogueRequest, buildSpeechRequest, buildStsRequest, type ProviderRequest } from '../lib/model-requests';
import { sendGeneration, retryDelay } from '../lib/model-transport';
import { DEFAULT_MODELS, estimateCredits, getModelCapabilities, OUTPUT_FORMATS, parseModels } from '../lib/models';
import { dialogueSchema, ttsSchema } from '../lib/schemas';

const speech = { voiceId: 'v01', modelId: 'eleven_v4', text: 'Привет 🌎' };
const line = { voiceId: 'v02', text: 'Hello!' };
const live = { model_id: speech.modelId, name: 'Eleven v4', can_do_text_to_speech: true };
const tts = () => buildSpeechRequest(speech);
const body = (request: ProviderRequest) => JSON.parse(String(request.body));
const audio = () => new Response(Uint8Array.of(1, 2, 3), { headers: { 'Content-Type': 'audio/mpeg' } });
const id = () => crypto.randomUUID();

test('metadata uses the current limit, never legacy subscription fields or substring model guesses', () => {
  const [model] = parseModels([null, { ...live, name: undefined, maximum_text_length_per_request: 9000,
    max_characters_request_subscribed_user: 99999, max_characters_request_free_user: 123, secret: 'private' }]);
  expect(model).not.toHaveProperty('secret');
  expect(model.name).toBe(speech.modelId);
  expect(getModelCapabilities(speech.modelId, model)).toMatchObject({ maxCharacters: 9000, limitSource: 'provider' });
  expect(getModelCapabilities('eleven_v3', model).maxCharacters).toBe(5000);
  expect(getModelCapabilities('new_sts_model', { model_id: 'new_sts_model', name: 'unknown', can_do_voice_conversion: true }))
    .toMatchObject({ known: false, tts: false, sts: false, maxCharacters: null });
  expect(getModelCapabilities('eleven_v3_conversational')).toMatchObject({ tts: false, dialogue: false, realtimeOnly: true });
  expect(() => buildSpeechRequest({ ...speech, model: { ...live, can_do_text_to_speech: false } })).toThrow();
  expect(() => buildSpeechRequest({ ...speech, model: { ...live, model_id: 'eleven_v3' } })).toThrow();
});

test('v4 Turbo TTS needs explicit discovery and cannot become HTTP dialogue by implication', () => {
  const modelId = 'eleven_v4_turbo';
  const model = { ...live, model_id: modelId };
  expect(getModelCapabilities(modelId)).toMatchObject({ needsDiscovery: true, tts: false });
  expect(getModelCapabilities(modelId, model)).toMatchObject({ tts: true, dialogue: false, maxCharacters: 100000 });
  expect(() => buildSpeechRequest({ ...speech, modelId })).toThrow();
  expect(body(buildSpeechRequest({ ...speech, modelId, model })).model_id).toBe(modelId);
  expect(() => buildDialogueRequest({ modelId, model, inputs: [line] })).toThrow();
});

test('legacy schemas and API validate Unicode limits without trimming, splitting or switching models', () => {
  for (const [modelId, max] of [
    ['eleven_v4', 100000], ['eleven_v3', 5000], ['eleven_multilingual_v2', 10000],
    ['eleven_flash_v2_5', 40000], ['eleven_turbo_v2_5', 40000], ['eleven_flash_v2', 30000],
  ] as const) {
    const text = ' ' + '🌎'.repeat(max - 2) + '\n';
    const request = { ...speech, modelId, text };
    expect(ttsSchema.parse(request).text).toBe(text);
    expect(body(buildSpeechRequest(request))).toMatchObject({ text, model_id: modelId });
    expect(ttsSchema.safeParse({ ...request, text: text + 'ё' }).success).toBe(false);
    expect(() => buildSpeechRequest({ ...request, text: text + 'ё' })).toThrow();
  }
  expect(ttsSchema.parse(line).modelId).toBe('eleven_v3');
  expect(() => buildSpeechRequest({ ...speech, model: { ...live, maximum_text_length_per_request: 1 } })).toThrow();
});

test('TTS and dialogue settings have different wire keys, with no v4 style, speed or speaker boost', () => {
  const options = {
    ...speech, expectedRevision: 'session_revision', stability: 0.4, similarityBoost: 0.9, cloneStrength: 0, seed: 0, withTimestamps: true,
    languageCode: 'yue', pronunciationDictionaryLocators: [{ pronunciationDictionaryId: 'dictionary', versionId: 'version' }],
    outputFormat: 'wav_44100', previousText: 'Before', nextText: 'After',
  };
  const request = buildSpeechRequest({ ...options, style: 1, useSpeakerBoost: true, speed: 1.2 });
  expect(request.url.href).toBe('https://api.elevenlabs.io/v1/text-to-speech/v01/with-timestamps?output_format=wav_44100');
  expect(body(request)).toEqual({
    model_id: speech.modelId, text: speech.text, voice_settings: { stability: 0.4, similarity_boost: 0.9, clone_strength: 0 },
    language_code: 'yue', seed: 0, previous_text: 'Before', next_text: 'After',
    pronunciation_dictionary_locators: [{ pronunciation_dictionary_id: 'dictionary', version_id: 'version' }],
  });
  const dialogue = buildDialogueRequest({ ...options, inputs: [line] });
  expect(dialogue.url.pathname).toBe('/v1/text-to-dialogue/with-timestamps');
  expect(body(dialogue)).toMatchObject({ inputs: [{ voice_id: 'v02', text: 'Hello!' }], seed: 0,
    settings: { stability: 0.4, similarity: 0.9, clone_strength: 0 }, previous_text: 'Before', future_text: 'After' });
  expect(body(dialogue)).not.toHaveProperty('voice_settings');
  expect(body(dialogue)).not.toHaveProperty('next_text');
  expect(JSON.stringify(body(dialogue))).not.toContain('session_revision');
});

test('v3 context is allowed, request stitching requires a supported model and provider history', () => {
  const v3 = { ...speech, modelId: 'eleven_v3' };
  const request = buildSpeechRequest({ ...v3, previousText: 'Before', speed: 1, stability: 0.5 });
  expect(body(request)).toMatchObject({ previous_text: 'Before', voice_settings: { stability: 0.5 } });
  expect(body(request).voice_settings).not.toHaveProperty('speed');
  expect(() => buildSpeechRequest({ ...v3, previousRequestIds: ['a'] })).toThrow();
  expect(() => buildSpeechRequest({ ...speech, nextRequestIds: ['a'], enableLogging: false })).toThrow();
  expect(() => buildSpeechRequest({ ...speech, nextRequestIds: ['a', 'b', 'c', 'd'] })).toThrow();
  const stitched = body(buildSpeechRequest({ ...speech, nextRequestIds: ['a', 'b', 'c'], nextText: 'After' }));
  expect(stitched.next_request_ids).toEqual(['a', 'b', 'c']);
  expect(stitched).not.toHaveProperty('next_text');
  expect(buildSpeechRequest({ ...speech, enableLogging: false }).url.searchParams.get('enable_logging')).toBe('false');
});

test('dialogue limits count unique voices and the entire script independently of line count', () => {
  const inputs = Array.from({ length: 20 }, (_, i) => ({ voiceId: 'v' + (i % 10), text: '🌎'.repeat(100) }));
  expect(dialogueSchema.parse({ inputs }).inputs).toHaveLength(20);
  expect(() => buildDialogueRequest({ modelId: 'eleven_v4', inputs: [...inputs, line] })).toThrow();
  expect(() => buildDialogueRequest({ modelId: 'eleven_v4', inputs: [...inputs.slice(0, 10), line] })).toThrow();
  expect(() => buildDialogueRequest({ modelId: 'eleven_v4', inputs: [line], previousText: 'a'.repeat(101) })).toThrow();
  expect(dialogueSchema.safeParse({ inputs: [line], modelId: 'eleven_multilingual_v2' }).success).toBe(false);
  expect(dialogueSchema.safeParse({ inputs: [line], seed: 0.5 }).success).toBe(false);
});

test('all documented formats are declared, invalid options and path fragments fail locally', () => {
  expect(new Set(OUTPUT_FORMATS).size).toBe(28);
  for (const format of OUTPUT_FORMATS) expect(buildSpeechRequest({ ...speech, outputFormat: format }).format).toBe(format);
  expect(body(buildSpeechRequest({ ...speech, seed: 4294967295 })).seed).toBe(4294967295);
  for (const patch of [
    { voiceId: '..' }, { voiceId: 'v/../../' }, { text: '  ' }, { seed: -1 }, { seed: NaN }, { seed: 4294967296 },
    { seed: 1.1 }, { outputFormat: 'mp3_fake' }, { modelId: 'eleven_voice_changer_v2' }, { stability: 2 },
    { similarityBoost: -0.01 }, { cloneStrength: 1.01 }, { modelId: 'eleven_multilingual_v2', languageCode: 'en' },
    { pronunciationDictionaryLocators: Array(4).fill({ pronunciationDictionaryId: 'p', versionId: 'v' }) },
    { languageCode: 'ja', model: { ...live, languages: [{ language_id: 'en', name: 'English' }] } },
  ]) expect(() => buildSpeechRequest({ ...speech, ...patch })).toThrow();
});

test('keep legacy STS, detect the uploaded format independently of output and use the voice changer endpoint', async () => {
  const models = DEFAULT_MODELS.filter(m => getModelCapabilities(m.model_id, m).sts);
  expect(models.map(m => m.model_id)).toEqual(expect.arrayContaining(['eleven_english_sts_v2', 'eleven_multilingual_sts_v2', 'eleven_voice_changer_v2']));
  for (const model of models) {
    const request = buildStsRequest({ modelId: model.model_id, voiceId: 'v01', audioBase64: 'AQID', expectedRevision: 'session_revision',
      inputMimeType: 'audio/webm;codecs=opus', outputFormat: 'wav_44100', seed: 0, removeBackgroundNoise: false });
    expect(request.url.href).toBe('https://api.elevenlabs.io/v1/voice-changer/v01?output_format=wav_44100');
    const data = request.body as FormData;
    const source = data.get('audio') as File;
    expect(source.type).toBe('audio/webm');
    expect(source.name).toBe('source.webm');
    expect(Array.from(new Uint8Array(await source.arrayBuffer()))).toEqual([1, 2, 3]);
    expect(data.get('model_id')).toBe(model.model_id);
    expect(data.get('seed')).toBe('0');
    expect(data.has('expectedRevision')).toBe(false);
    expect(data.get('remove_background_noise')).toBe('false');
  }
});

test('credit estimates use per-model rates, discount, Unicode counts and explicit unknowns', () => {
  expect(estimateCredits('🌎🌎🌎', 'eleven_v4')).toBe(3);
  expect(estimateCredits('abc', 'eleven_flash_v2_5')).toBe(2);
  expect(estimateCredits('abcd', live.model_id, { ...live,
    model_rates: { character_cost_multiplier: 1.5, cost_discount_multiplier: 0.5 } })).toBe(3);
  expect(estimateCredits('abc', 'unknown')).toBeNull();
  expect(estimateCredits('abc', 'eleven_english_sts_v2')).toBeNull();
});

test('missing key and invalid input never call the network', async () => {
  let calls = 0;
  const send = async () => { calls++; return audio(); };
  expect(await sendGeneration(null, tts, send)).toMatchObject({ ok: false, uncertain: false });
  expect(await sendGeneration(id(), () => buildSpeechRequest({ ...speech, text: '' }), send))
    .toMatchObject({ ok: false, uncertain: false });
  expect(calls).toBe(0);
});

test('TTS transport preserves receipts and usable alignment without retaining files or exposing keys', async () => {
  const alignment = { characters: ['a'], character_start_times_seconds: [0], character_end_times_seconds: [0.2] };
  const result = await sendGeneration('mock', () => buildSpeechRequest({ ...speech, withTimestamps: true }), async (url, init) => {
    expect(String(url)).toContain('/with-timestamps');
    expect(init).toMatchObject({ method: 'POST', cache: 'no-store', redirect: 'error', credentials: 'omit',
      headers: { 'xi-api-key': 'mock', 'Content-Type': 'application/json' } });
    return Response.json({ audio_base64: 'AQID', alignment, normalized_alignment: { ...alignment, characters: [] } },
      { headers: { 'request-id': 'req', 'character-cost': '0' } });
  });
  expect(result).toMatchObject({ ok: true, value: {
    requestId: 'req', characterCost: 0, sizeBytes: 3, audioBase64: 'AQID', alignment, normalizedAlignment: null,
  } });
  if (result.ok) {
    expect(result.value).not.toHaveProperty('audioUrl');
    expect(result.value).not.toHaveProperty('alignmentFilename');
    expect(result.value.filename).toMatch(/^[a-z0-9-]+\.mp3$/);
  }
  for (const cost of [undefined, '', 'not-a-number', '-1', 'Infinity']) {
    const response = audio();
    if (cost != null) response.headers.set('character-cost', cost);
    expect(await sendGeneration(id(), tts, async () => response)).toMatchObject({ ok: true, value: { characterCost: null } });
  }
});

for (const status of [401, 403, 408, 422, 429, 500, 503]) {
  test('HTTP ' + status + ' returns a sanitized error and is never retried', async () => {
    let calls = 0;
    const key = id();
    const send = async () => {
      calls++;
      return new Response('private prompt ' + key, { status, headers: {
        'request-id': 'req', ...(status === 429 ? { 'Retry-After': '60' } : {}),
      } });
    };
    const result = await sendGeneration(key, tts, send);
    expect(result).toMatchObject({ ok: false, status, requestId: 'req', uncertain: status >= 500 || status === 408 });
    expect(JSON.stringify(result)).not.toContain(key);
    if (status === 429) {
      expect(result).toMatchObject({ retryAfterMs: 60000 });
      expect(await sendGeneration(key, tts, send)).toMatchObject({ ok: false, uncertain: false });
      expect(await sendGeneration(id(), tts, async () => audio())).toMatchObject({ ok: true });
    }
    expect(calls).toBe(1);
  });
}

test('Retry-After handles HTTP dates, past dates and invalid values', () => {
  expect(retryDelay('Thu, 01 Jan 1970 00:01:00 GMT', 10000)).toBe(50000);
  expect(retryDelay('Thu, 01 Jan 1970 00:01:00 GMT', 61000)).toBe(0);
  for (const value of ['invalid', '-1', '1e100', '', null]) expect(retryDelay(value, 0)).toBeNull();
});

test('timeouts, offline errors, unreadable bodies and cancellations preserve ambiguous billing status', async () => {
  const providers = [
    async () => { throw new DOMException('timeout', 'TimeoutError'); },
    async () => { throw new DOMException('abort', 'AbortError'); },
    async () => { throw new TypeError('network failed'); },
    async () => new Response(null),
    async () => Response.json({ detail: 'unusable' }),
    async () => new Response(new ReadableStream({ start(c) { c.error(Error('disconnected')); } }),
      { headers: { 'request-id': 'charged', 'character-cost': '7.5' } }),
  ];
  for (const provider of providers) {
    let calls = 0;
    const result = await sendGeneration(id(), tts, async () => { calls++; return provider(); });
    expect(result).toMatchObject({ ok: false, uncertain: true });
    if (provider === providers.at(-1)) expect(result).toMatchObject({ requestId: 'charged', characterCost: 7.5 });
    expect(calls).toBe(1);
  }
});

test('one key cannot duplicate an in-flight call or exceed two requests, out-of-order results remain independent', async () => {
  const key = id();
  const resolvers: Array<(r: Response) => void> = [];
  const submit = (text: string) => sendGeneration(key, () => buildSpeechRequest({ ...speech, text }),
    () => new Promise(resolve => resolvers.push(resolve)));
  const a = submit('first');
  const b = submit('second');
  expect(await submit('first')).toMatchObject({ ok: false, uncertain: false });
  expect(await submit('third')).toMatchObject({ ok: false, uncertain: false });
  expect(resolvers).toHaveLength(2);
  const completed = audio();
  completed.headers.set('request-id', 'second');
  resolvers[1](completed);
  expect(await b).toMatchObject({ ok: true, value: { requestId: 'second' } });
  resolvers[0](new Response(null, { status: 500 }));
  expect(await a).toMatchObject({ ok: false, uncertain: true });
  expect(await sendGeneration(key, tts, async () => audio())).toMatchObject({ ok: true });
});
