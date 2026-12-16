import { expect, test } from '@playwright/test';
import {
  type LongformJob, checkEnding, checkLongformJob, editSegment, newLongformJob, replaceSegment,
  segmentState, selectedTake, selectTake, splitLongform, splitModes, unresolved
} from '../lib/longform';
import {
  type LongformSettings, type PendingSave, type Recording, buildRequest, planLongform, receivedTake,
  retryUntil, runLongform, settingsChanges
} from '../lib/longform-queue';
import { assembleWav, peaks, WAV_RATE } from '../lib/longform-audio';
import type { GenerationResult } from '../lib/model-transport';
import { STITCH_MAX_AGE_MS } from '../lib/models';

const settings: LongformSettings = {
  voiceId: 'narrator', modelId: 'eleven_multilingual_v2', outputFormat: 'mp3_44100_128',
  seed: 127, withTimestamps: true
};
const job = () => newLongformJob('First. Middle. Last', 'Chapter', 'sentences', 500, null);
const align = (text: string) => ({
  characters: [...text],
  character_start_times_seconds: [...text].map((_, i) => i * 0.1),
  character_end_times_seconds: [...text].map((_, i) => i * 0.1 + 0.1)
});
const success = (text: string): GenerationResult => ({
  ok: true, value: {
    id: crypto.randomUUID(), filename: 'audio.mp3', requestId: crypto.randomUUID(), characterCost: text.length,
    audioBase64: 'AQID', processingTimeMs: 200, sizeBytes: 3, alignment: align(text), normalizedAlignment: null
  }
});

function queue(initial = job()) {
  let stored = structuredClone(initial);
  const recordings: Recording[] = [];
  const sent: string[] = [];
  const options: Parameters<typeof runLongform>[1] = {
    settings, scope: 'missing', voiceName: 'Narrator', cap: 5000,
    stopped: () => false, beforeSubmit: async () => {},
    save: async (j, result) => {
      if (j.revision !== stored.revision) throw Error('CAS conflict');
      expect(checkLongformJob(j)).toBe(true);
      stored = structuredClone({ ...j, revision: j.revision + 1 });
      if (result) recordings.push(result);
      return stored;
    },
    send: async request => {
      expect(stored.segments.some(s => unresolved(s)?.text === request.text)).toBe(true);
      sent.push(request.text);
      return success(request.text);
    },
    progress: () => {}, received: () => {}, rateLimited: () => {}
  };
  return { options, sent, recordings, reload: () => structuredClone(stored) };
}

test('reconstruct exact Unicode, punctuation, audio tags, CRLF and unterminated endings in each mode', () => {
  const script = '  [whispers] “A. B?”\r\n\r\n你好。 ❤️ 👨‍👩‍👦 e\u0301 كَيْفَ؟\n  <break time="1s"/> 끝!\r\nlast word   ';
  const boundaries = new Set([...new Intl.Segmenter().segment(script)].map(g => g.index));
  for (const mode of splitModes) {
    for (const max of [24, 35, 1000]) {
      const spans = splitLongform(script, max, mode);
      expect(spans.map(s => s.text).join('')).toBe(script);
      expect(spans.every(s => s.text.length <= max && s.text.length > 0 &&
        boundaries.has(s.start) && s.text === script.slice(s.start, s.end))).toBe(true);
      expect(spans.some(s => s.text.includes('[whispers]'))).toBe(true);
      expect(spans.some(s => s.text.includes('<break time="1s"/>'))).toBe(true);
    }
  }
  expect(splitLongform('One\r\nTwo\r\n\r\nThree', 50, 'paragraphs').map(s => s.text)).toEqual(['One\r\nTwo\r\n\r\n','Three']);
  expect(splitLongform('First. 中。 عربي؟ End', 50, 'sentences').map(s => s.text)).toEqual(['First. ','中。 ','عربي؟ ','End']);
  expect(splitLongform('', 50, 'smart')).toEqual([]);
});

test('long hard splits are bounded, oversized graphemes and chapters fail before submission', () => {
  const script = '👩‍💻'.repeat(20_000);
  const spans = splitLongform(script, 999, 'smart');
  expect(spans.every(s => s.text.length <= 999 && s.text.length % 5 === 0)).toBe(true);
  expect(spans.map(s => s.text).join('')).toBe(script);
  expect(() => splitLongform('👩‍💻', 4, 'lines')).toThrow('grapheme');
  expect(() => splitLongform('[long pause]', 3, 'lines')).toThrow('tag');
  expect(() => splitLongform('a\n'.repeat(501), 500, 'lines')).toThrow('500');
  expect(() => splitLongform(script + '.', 50, 'smart')).toThrow('100,000');
});

test('plan uses a strict whole-segment cap, account limit and unknown prices', () => {
  expect(planLongform(job(), settings, 'missing', 7)).toEqual({ indexes: [0], units: 7, credits: 7, remaining: 3 });
  expect(planLongform(job(), settings, 'missing', 6).indexes).toEqual([]);
  expect(planLongform(job(), settings, 2, NaN).indexes).toEqual([]);
  const model = { name: 'Turbo', model_id: 'eleven_v4_turbo', can_do_text_to_speech: true };
  expect(planLongform(job(), { ...settings, modelId: model.model_id, model }, 2, 100).credits).toBeNull();
  expect(() => planLongform(job(), { ...settings, modelId: model.model_id, model: {
    ...model, maximum_text_length_per_request: 5
  } }, 'missing', 100)).toThrow('limit of 5');
});

test('only an edited segment is regenerated and every take survives selection, undo and restoration', async () => {
  for (const i of [1, 0, 2]) {
    const q = queue();
    const saved = await runLongform(q.reload(), q.options);
    expect(q.sent).toEqual(['First. ', 'Middle. ', 'Last']);
    const original = saved.segments[i];
    const changed = replaceSegment(saved, i, editSegment(original, 'Corrected.'));
    const fixed = await runLongform(changed, q.options);
    expect(q.sent.slice(3)).toEqual(['Corrected.']);
    expect(fixed.source).toBe(saved.source);
    expect(fixed.generationIds).toHaveLength(4);
    expect(selectedTake(fixed.segments[i])?.text).toBe('Corrected.');
    expect(selectTake(fixed.segments[i], 0).text).toBe(original.text);
    expect(editSegment(fixed.segments[i], original.text).selected).toBe(0);
    const alt = await runLongform(fixed, { ...q.options, scope: i });
    expect(alt.segments[i].takes).toHaveLength(3);
    expect(alt.segments[i].selected).toBe(1);
    expect(q.recordings.map(r => r.metadata.id)).toEqual(alt.generationIds);
    expect(planLongform(alt, settings, 'missing', 5000).indexes).toEqual([]);
    expect(checkLongformJob({ ...alt, generationIds: alt.generationIds.slice(1) })).toBe(false);
    expect(checkLongformJob({ ...alt, segments: alt.segments.slice(1) } as LongformJob)).toBe(false);
  }
});

test('fresh neighboring IDs only with the same model, voice and provider history. v3 and expired IDs use text', async () => {
  const q = queue();
  const saved = await runLongform(q.reload(), q.options);
  const left = selectedTake(saved.segments[0])!;
  const right = selectedTake(saved.segments[2])!;
  const now = Date.now();
  const req = buildRequest(saved, 1, settings, now);
  expect(req.previousRequestIds).toEqual([left.requestId]);
  expect(req.nextRequestIds).toEqual([right.requestId]);
  expect(req.previousText).toBeUndefined();
  for (const variant of [{ modelId: 'eleven_v3' }, { voiceId: 'other' }, { enableLogging: false }]) {
    const r = buildRequest(saved, 1, { ...settings, ...variant }, now);
    expect(r.previousText).toBe('First. ');
    expect(r.nextText).toBe('Last');
    expect(r.previousRequestIds).toBeUndefined();
  }
  expect(buildRequest(saved, 1, settings, now + STITCH_MAX_AGE_MS).nextRequestIds).toBeUndefined();
  expect(buildRequest(saved, 0, settings, now).previousText).toBeUndefined();
  expect(buildRequest(saved, 2, settings, now).nextRequestIds).toBeUndefined();
});

test('missing and normalized alignment require listening, a probable cut pauses after saving once', async () => {
  expect(checkEnding('OK', null)).toBe('listen');
  expect(checkEnding('123', align('one two three'))).toBe('listen');
  expect(checkEnding('Hello!', align('Hello'))).toBe('aligned');
  const q = queue();
  await expect(runLongform(q.reload(), { ...q.options, send: async () => success('Fir') })).rejects.toThrow('missing ending');
  expect(q.recordings).toHaveLength(1);
  expect(segmentState(q.reload().segments[0])).toBe('Check ending');
  expect(planLongform(q.reload(), settings, 'missing', 5000).indexes).toEqual([1, 2]);
});

test('401/403/429/5xx never auto-retry, partial results remain durable, rate delay survives reload', async () => {
  for (const status of [401, 403, 429, 500, 503]) {
    const q = queue();
    let calls = 0;
    let until = 0;
    await expect(runLongform(q.reload(), {
      ...q.options,
      rateLimited: value => { until = value; },
      send: async r => ++calls === 1 ? success(r.text) : {
        ok: false, error: 'HTTP ' + status, status, uncertain: status >= 500, retryAfterMs: status === 429 ? 5000 : null,
        requestId: 'failed-request', characterCost: null
      }
    })).rejects.toThrow('HTTP ' + status);
    const reload = q.reload();
    expect(calls).toBe(2);
    expect(q.recordings).toHaveLength(1);
    expect(unresolved(reload.segments[1])?.state).toBe(status >= 500 ? 'unknown' : 'rejected');
    expect(planLongform(reload, settings, 'missing', 5000).indexes).toEqual([2]);
    if (status === 429) {
      expect(until).toBeGreaterThan(Date.now());
      expect(retryUntil(reload)).toBe(until);
      await expect(runLongform(reload, q.options)).rejects.toThrow('rate limit');
    }
  }
});

test('timeout, process death, explicit manual retry and non-billable history recovery', async () => {
  const q = queue();
  let submitted: LongformJob | undefined;
  await expect(runLongform(q.reload(), { ...q.options, send: async () => {
    submitted = q.reload();
    throw Error('Timeout');
  } })).rejects.toThrow('may have been billed');
  expect(unresolved(submitted!.segments[0])?.state).toBe('submitted');
  expect(planLongform(submitted!, settings, 'missing', 100).indexes).toEqual([1, 2]);
  const reload = q.reload();
  expect(unresolved(reload.segments[0])?.state).toBe('unknown');
  await expect(runLongform(reload, { ...q.options, scope: 0 })).rejects.toThrow('Review');
  const recovered = receivedTake(reload, 0, {
    id: 'recovery', requestId: 'id', characterCost: null, audioBase64: 'AQID', filename: 'recovered.mp3', processingTimeMs: 0
  });
  expect(recovered.job.segments[0].attempts).toEqual([]);
  expect(selectedTake(recovered.job.segments[0])?.cost).toBeNull();
  expect(q.sent).toEqual([]);
  const retried = await runLongform(reload, { ...q.options, scope: 0, approvedRetry: true });
  expect(q.sent).toHaveLength(1);
  expect(retried.segments[0].attempts[0].resolved).toBe(true);
});

test('offline, pause and concurrent tabs never issue a second paid request', async () => {
  const q = queue();
  const start = q.reload();
  await expect(runLongform(start, { ...q.options, beforeSubmit: async () => { throw Error('Offline'); } })).rejects.toThrow('Offline');
  expect(q.sent).toHaveLength(0);
  expect(q.reload()).toEqual(start);
  const options = { ...q.options, stopped: () => q.recordings.length > 0 };
  const races = await Promise.allSettled([runLongform(start, options), runLongform(start, options)]);
  expect(races.filter(r => r.status === 'rejected')).toHaveLength(1);
  expect(q.sent).toHaveLength(1);
  expect(q.recordings).toHaveLength(1);
  expect(q.reload().generationIds).toHaveLength(1);
});

test('quota after paid response leaves downloadable bytes and supports a free retry of just the local commit', async () => {
  const q = queue();
  const pending: PendingSave[] = [];
  await expect(runLongform(q.reload(), {
    ...q.options, received: p => { if (p) pending.push(p); },
    save: async (j, clip) => {
      if (clip) throw Error('QuotaExceededError');
      return q.options.save(j);
    }
  })).rejects.toThrow('Download');
  expect(unresolved(q.reload().segments[0])?.state).toBe('received');
  const last = pending.at(-1)!;
  expect(last.result.audioBlob.size).toBe(3);
  const saved = await q.options.save(last.job, last.result);
  expect(q.sent).toHaveLength(1);
  expect(saved.generationIds).toHaveLength(1);
});

test('local WAV header, mono downmix, pauses, trims, resampling guard and memory ceiling', async () => {
  const q = queue();
  const saved = await runLongform(q.reload(), q.options);
  const clips = saved.segments;
  clips[0].pauseMs = 100;
  clips[2].pauseMs = 2000;
  selectedTake(clips[1])!.trimStart = 20;
  selectedTake(clips[1])!.trimEnd = 10;
  const audio = {
    sampleRate: WAV_RATE, numberOfChannels: 2, length: WAV_RATE,
    getChannelData: (channel: number) => new Float32Array(WAV_RATE).fill(channel ? 0.5 : 1)
  };
  expect(peaks(audio, 4)).toEqual([1,1,1,1]);
  const decode = async () => audio;
  const wav = await assembleWav(clips, { decode });
  const result = new DataView(await wav.arrayBuffer());
  expect(wav.size).toBe(44 + Math.round(3.07 * WAV_RATE) * 2);
  expect(result.getUint32(4, true)).toBe(wav.size - 8);
  expect(result.getUint16(22, true)).toBe(1);
  expect(result.getUint32(24, true)).toBe(WAV_RATE);
  expect(result.getUint32(40, true)).toBe(wav.size - 44);
  expect(result.getInt16(44, true)).toBe(24575);
  expect(result.getInt16(44 + WAV_RATE * 2, true)).toBe(0);
  await expect(assembleWav(clips, { decode, byteLimit: 80 })).rejects.toThrow('shorter range');
  await expect(assembleWav(clips, { decode: async () => ({ ...audio, sampleRate: 22050 }) })).rejects.toThrow('resample');
  await expect(assembleWav(clips, { decode, stopped: () => true })).rejects.toThrow('cancelled');
  selectedTake(clips[0])!.trimStart = 1500;
  await expect(assembleWav(clips, { decode })).rejects.toThrow('entire recording');
});

test('identical timestamps never confirm that an entire sentence was spoken', () => {
  expect(checkEnding('Done', {
    characters: [...'Done'], character_start_times_seconds: [0.2,0.2,0.2,0.2],
    character_end_times_seconds: [0.3,0.3,0.3,0.3]
  })).toBe('listen');
});

test('retry and history import retain language, dictionaries and clone settings without a session marker', async () => {
  const q = queue();
  const custom: LongformSettings = {
    ...settings, expectedRevision: 'sensitive-session-marker', modelId: 'eleven_v4',
    languageCode: 'ru', cloneStrength: 0.6,
    pronunciationDictionaryLocators: [{ pronunciationDictionaryId: 'd', versionId: 'v' }]
  };
  let session: string | undefined;
  await expect(runLongform(q.reload(), { ...q.options, settings: custom, send: async request => {
    session = request.expectedRevision;
    throw Error('Timed out');
  } })).rejects.toThrow('interrupted');
  expect(session).toBe(custom.expectedRevision);
  const loaded = q.reload();
  expect(JSON.stringify(loaded)).not.toContain('sensitive-session-marker');
  expect(settingsChanges(loaded, custom)).toEqual([]);
  const imported = receivedTake(loaded, 0, {
    id: 'imported', requestId: 'known', audioBase64: 'AQID', characterCost: null, processingTimeMs: 0, filename: 'audio.mp3'
  });
  expect(imported.result.metadata).toMatchObject({
    languageCode: 'ru', cloneStrength: 0.6, pronunciationDictionaryLocators: custom.pronunciationDictionaryLocators
  });
  expect(settingsChanges(imported.job, { ...settings, voiceId: 'next', seed: null })).toEqual(
    expect.arrayContaining(['modelId','voiceId','seed','languageCode','cloneStrength','pronunciationDictionaryLocators'])
  );
});

test('credit cap blocks unknown and excess costs, checks provider-reported cost between sends', async () => {
  const q = queue();
  await expect(runLongform(q.reload(), { ...q.options, creditLimit: 10 })).rejects.toThrow('Credit');
  const turbo = { name: 'Turbo', model_id: 'eleven_v4_turbo', can_do_text_to_speech: true };
  await expect(runLongform(q.reload(), {
    ...q.options, settings: { ...settings, modelId: turbo.model_id, model: turbo }, creditLimit: 999
  })).rejects.toThrow('Credit');
  expect(q.sent).toHaveLength(0);
  await expect(runLongform(q.reload(), {
    ...q.options, creditLimit: 20, send: async request => {
      const result = await q.options.send(request);
      if (result.ok) result.value.characterCost = 25;
      return result;
    }
  })).rejects.toThrow('Credit');
  expect(q.sent).toHaveLength(1);
  expect(q.recordings).toHaveLength(1);
});

test('concatenating adjacent WAV ranges preserves the exact pause across the range boundary', async () => {
  const q = queue();
  const { segments } = await runLongform(q.reload(), q.options);
  segments[0].pauseMs = 500;
  const decode = async () => ({
    sampleRate: WAV_RATE, numberOfChannels: 1, length: WAV_RATE,
    getChannelData: () => new Float32Array(WAV_RATE).fill(0.1)
  });
  const a = await assembleWav([segments[0]], { decode, includeTrailingPause: true });
  const b = await assembleWav([segments[1]], { decode });
  const full = await assembleWav(segments.slice(0, 2), { decode });
  expect(a.size + b.size - 88).toBe(110250 * 2);
  const combined = Buffer.from(await new Blob([a.slice(44), b.slice(44)]).arrayBuffer());
  expect(combined.equals(Buffer.from(await full.slice(44).arrayBuffer()))).toBe(true);
});

test('two internal pauses insert exact silence without changing any PCM on either side', async () => {
  const q = queue();
  const saved = await runLongform(q.reload(), q.options);
  const clip = saved.segments[0];
  const samples = Float32Array.from({ length: WAV_RATE }, (_,i) => 0.7*Math.sin(i/23));
  const decode = async () => ({
    sampleRate: WAV_RATE, numberOfChannels: 1, length: WAV_RATE, getChannelData: () => samples
  });
  const render = async () => Buffer.from(await (await assembleWav([clip], { decode })).arrayBuffer()).subarray(44);
  const before = await render();
  const take = selectedTake(clip)!;
  take.silences = [{atMs: 200,durationMs: 2500},{atMs: 800, durationMs: 100}];
  expect(checkLongformJob(saved)).toBe(true);
  const a = 2*8820, b = 2*35280;
  const after = await render();
  expect(after.equals(Buffer.concat([before.subarray(0,a),Buffer.alloc(WAV_RATE*5),before.subarray(a,b),Buffer.alloc(8820),before.subarray(b)]))).toBe(true);
  await expect(assembleWav([clip],{decode,byteLimit: before.length+44})).rejects.toThrow('shorter range');
  take.silences.reverse();
  expect(checkLongformJob(saved)).toBe(false);
  take.silences=[];
  expect((await render()).equals(before)).toBe(true);
});
