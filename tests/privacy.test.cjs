const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const { resolve, dirname } = require('node:path');
const ts = require('typescript');
const { sealData } = require('iron-session');

// Compile local modules only. Framework cookie access is simulated. Session encryption,
// the provider SDK, request building and error handling run as in the actual actions.
const root = resolve(__dirname, '..');
const config = { IRON_SESSION_SECRET_KEY: randomBytes(32).toString('hex') };
const modules = new Map();
let jar;
function load(id, parent = root) {
  if (id === 'server-only') return {};
  if (id === '@/env.mjs') return { env: config };
  if (id === 'next/headers') return { cookies: async () => jar };
  if (!id.startsWith('@/') && !id.startsWith('.')) return require(id);
  const target = id.startsWith('@/') ? resolve(root, id.slice(2)) : resolve(parent, id);
  const path = existsSync(target + '.ts') ? target + '.ts' : resolve(target, 'index.ts');
  if (modules.has(path)) return modules.get(path);
  const source = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const result = {};
  modules.set(path, result);
  new Function('require', 'exports', source.outputText)((ref) => load(ref, dirname(path)), result);
  return result;
}

function cookieStore() {
  const values = new Map();
  return {
    get: (name) => values.get(name),
    set: (name, value, options) => values.set(name, { value, ...options }),
  };
}
process.env.NODE_ENV = 'production';
process.env.ELEVENLABS_API_KEY = 'inert-test-env-key';
const actions = load('@/app/actions/manage-api-key');
const session = load('@/lib/server/api-key');
const route = load('@/app/api/session/route');
const { getApiKey } = load('@/lib/server/api-key');
const { getConversationToken } = load('@/app/actions/manage-agents');
const { createSoundEffect } = load('@/app/actions/create-sound-effect');
const { recoverHistory } = load('@/app/actions/recover-history');
const { providerFetch } = load('@/lib/server/provider-fetch');
const { createTranscription } = load('@/app/actions/create-transcription');
const { getVoices, addVoice, editVoice } = load('@/app/actions/manage-voices');
const cookieName = 'elevenlabs-session';
const key = 'synthetic-' + randomBytes(16).toString('hex');

beforeEach((t) => {
  jar = cookieStore();
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Tests have no live network access'); });
});

test('missing and invalid cookies never authorize via host configuration', async () => {
  for (const badCookie of ['', 'invalid']) {
    jar.set(cookieName, badCookie);
    assert.deepEqual(await getApiKey(), { ok: true, value: null });
    assert.equal((await createSoundEffect({ text: 'a' })).ok, false);
    assert.equal((await getConversationToken('agent_1')).ok, false);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('cookie isolation, replacement, legacy session and explicit deletion', async () => {
  assert.equal('getApiKey' in actions, false);
  assert.equal('setApiKey' in actions, false);
  const profileA = jar;
  const saved = await session.updateKey(key);
  assert.equal(saved.ok, true);
  assert.equal(JSON.stringify(saved).includes(key), false);
  const cookie = jar.get(cookieName);
  assert.equal(cookie.value.includes(key), false);
  assert.equal(cookie.httpOnly && cookie.secure && cookie.sameSite === 'strict', true);
  assert.ok(cookie.maxAge > 0 && cookie.maxAge <= 14 * 86400);
  assert.equal(await session.keyRevision(), saved.value);
  const profileB = cookieStore();
  jar = profileB;
  assert.equal(await session.keyRevision(), null);
  jar.set(cookieName, await sealData({ apiKey: 'legacy' }, { password: config.IRON_SESSION_SECRET_KEY }));
  assert.equal((await getApiKey()).value, 'legacy');
  jar = profileA;
  assert.equal((await getApiKey()).value, key);
  assert.notEqual((await session.updateKey('replacement')).value, saved.value);
  assert.equal((await session.updateKey('not\na key')).ok, false);
  assert.equal((await getApiKey()).value, 'replacement');
  await session.updateKey(null);
  assert.equal(jar.get(cookieName).maxAge, 0);
  assert.equal(await session.keyRevision(), null);
  jar = profileB;
  assert.equal((await getApiKey()).value, 'legacy');
});

test('session endpoint accepts same-origin JSON only and never echoes a key', async () => {
  const request = (origin, body = JSON.stringify({ key }), type = 'application/json') =>
    new Request('https://workbench.test/api/session', {
      method: 'POST', headers: { host: 'workbench.test', origin, 'content-type': type }, body,
    });
  const origin = 'https://workbench.test';
  assert.equal((await route.POST(request('https://other.test'))).status, 403);
  assert.equal((await route.POST(request('http://workbench.test'))).status, 403);
  assert.equal((await route.POST(request(origin, '{}', 'text/plain'))).status, 415);
  assert.equal((await route.POST(request(origin, 'invalid'))).status, 400);
  assert.equal((await route.POST(request(origin, 'a'.repeat(4097)))).status, 413);
  assert.equal(jar.get(cookieName), undefined);
  const updated = await route.POST(request(origin));
  assert.equal(updated.status, 200);
  assert.equal((await updated.text()).includes(key), false);
  assert.equal((await getApiKey()).value, key);
  const check = await route.GET();
  assert.equal(check.headers.get('cache-control'), 'private, no-store');
  assert.equal((await check.text()).includes(key), false);
});

test('a missing or weak server secret cannot be used to store keys', async () => {
  const initial = config.IRON_SESSION_SECRET_KEY;
  try {
    config.IRON_SESSION_SECRET_KEY = 'short';
    assert.equal((await session.updateKey(key)).ok, false);
    assert.equal(jar.get(cookieName), undefined);
  } finally {
    config.IRON_SESSION_SECRET_KEY = initial;
  }
});

test('SDK performs one POST on failure and does not return sensitive provider details', async () => {
  await session.updateKey(key);
  for (const status of [401, 403, 429, 503]) {
    fetch.mock.resetCalls();
    fetch.mock.mockImplementation(() => Response.json({ detail: key }, { status }));
    const response = await createSoundEffect({ text: 'private prompt' });
    assert.equal(response.ok, false);
    assert.ok(response.error.includes(String(status)));
    assert.equal(JSON.stringify(response).includes(key), false);
    assert.equal(fetch.mock.callCount(), 1);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(new URL(url).pathname, '/v1/sound-generation');
    assert.equal(options.method, 'POST');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(new Headers(options.headers).get('xi-api-key'), key);
  }
});

test('upload handlers only accept browser media and reject SDK path descriptors', async () => {
  await session.updateKey(key);
  const descriptor = { path: 'synthetic-test-only' };
  assert.equal((await createTranscription({ file: descriptor })).ok, false);
  assert.equal((await addVoice({ files: [descriptor] })).ok, false);
  assert.equal((await editVoice('voice', { files: [descriptor] })).ok, false);
  assert.equal(fetch.mock.callCount(), 0);
});

test('voice search uses v2 pagination and never exposes private sharing records', async () => {
  await session.updateKey(key);
  fetch.mock.mockImplementation(url => {
    const next = new URL(url).searchParams.get('next_page_token');
    return Response.json({
      voices: [
        { voice_id: 'default', name: 'Common', sdk_private: key },
        { voice_id: next ? 'second' : 'first' },
      ],
      next_page_token: next ? null : 'cursor', has_more: !next, total_count: 2,
    });
  });
  const result = await getVoices();
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.ok, true);
  assert.equal(result.value.partial, false);
  assert.deepEqual(result.value.voices.map(voice => voice.voiceId), ['default', 'first', 'second']);
  assert.equal(JSON.stringify(result).includes(key), false);
  for (const call of fetch.mock.calls) {
    const url = new URL(call.arguments[0]);
    assert.equal(url.pathname, '/v2/voices');
    assert.equal(url.searchParams.get('page_size'), '100');
  }
});

test('voice search stops cyclic tokens and reports truncated results', async () => {
  await session.updateKey(key);
  fetch.mock.mockImplementation(() => Response.json({
    voices: [{ voice_id: 'only' }], has_more: true, next_page_token: 'same', total_count: 20,
  }));
  const result = await getVoices();
  assert.equal(result.ok, true);
  assert.equal(result.value.partial, true);
  assert.equal(fetch.mock.callCount(), 2);
});

test('agent token checks status and destinations, with no logging of provider error bodies', async () => {
  await session.updateKey(key);
  assert.throws(() => providerFetch('https://example.invalid'));
  assert.equal((await getConversationToken('invalid id')).ok, false);
  assert.equal(fetch.mock.callCount(), 0);
  fetch.mock.mockImplementation(() => Response.json({ token: key, detail: key }, { status: 403 }));
  const result = await getConversationToken('agent_123');
  assert.equal(result.ok, false);
  assert.equal(JSON.stringify(result).includes(key), false);
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(() => Response.json({ token: 'ephemeral', detail: key }));
  assert.deepEqual(await getConversationToken('agent_123'), { ok: true, value: { token: 'ephemeral' } });
});

const lookup = { text: 'private script', modelId: 'v3', voiceId: 'voice', submittedAt: 1_750_000_000_000 };
const hit = {
  source: 'TTS', history_item_id: 'item1', request_id: 'req_1', date_unix: lookup.submittedAt / 1000,
  text: lookup.text, model_id: lookup.modelId, voice_id: lookup.voiceId, content_type: 'audio/mpeg',
};

test('a stale key revision stops billable generation before sending a request', async () => {
  const { generateSpeechWorkbench } = load('@/app/actions/create-speech-workbench');
  await session.updateKey(key);
  const result = await generateSpeechWorkbench({
    voiceId: 'voice', modelId: 'eleven_v4', text: 'Hi', expectedRevision: 'stale',
  });
  assert.equal(result.ok, false);
  assert.equal(result.uncertain, false);
  assert.match(result.error, /connection changed/i);
  assert.equal(fetch.mock.callCount(), 0);
});

test('recovery only reads the selected audio, never returning unrelated metadata', async () => {
  await session.updateKey(key);
  for (const requestId of ['req_1', null]) {
    fetch.mock.resetCalls();
    fetch.mock.mockImplementation((url) => url.endsWith('/audio')
      ? new Response(new Uint8Array([0, 1, 2]), { headers: { 'content-type': 'audio/mpeg' } })
      : Response.json({ history: [{ ...hit, text: key, request_id: 'other' }, hit] }));
    const result = await recoverHistory({ ...lookup, requestId });
    assert.equal(result.ok, true);
    assert.equal(result.value.matchedBy, requestId ? 'requestId' : 'metadata');
    assert.equal(result.value.audioBase64, 'AAEC');
    assert.equal(JSON.stringify(result).includes(key), false);
    assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), [
      'https://api.elevenlabs.io/v1/history?page_size=30&sort_direction=desc',
      'https://api.elevenlabs.io/v1/history/item1/audio',
    ]);
    for (const call of fetch.mock.calls) {
      const [, init] = call.arguments;
      assert.equal(init.method ?? 'GET', 'GET');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.redirect, 'error');
      assert.equal(init.body, undefined);
      assert.equal(init.headers['xi-api-key'], key);
    }
  }
});

test('no history access without a key, no guessing between multiple or stale takes', async () => {
  assert.equal((await recoverHistory(lookup)).ok, false);
  assert.equal(fetch.mock.callCount(), 0);
  await session.updateKey(key);
  for (const [history, requestId] of [
    [[hit, { ...hit, request_id: 'other' }]], [[hit], 'missing-id'], [[]],
    [[{ ...hit, date_unix: hit.date_unix - 6 }]], [[{ ...hit, date_unix: hit.date_unix + 301 }]],
    [[{ ...hit, history_item_id: 'invalid id' }]], [[{ ...hit, source: 'STS' }]],
  ]) {
    fetch.mock.resetCalls();
    fetch.mock.mockImplementation(() => Response.json({ history }));
    assert.equal((await recoverHistory({ ...lookup, requestId })).ok, false);
    assert.equal(fetch.mock.callCount(), 1);
  }
});

test('no embedded provider keys or server audio cache code in the working tree', () => {
  const paths = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root })
    .toString().split('\0').filter(name => /\.(?:[cm]?[jt]sx?|md|json|ya?ml|html)$/i.test(name));
  const flagged = [];
  for (const name of paths) {
    const path = resolve(root, name);
    if (!existsSync(path)) continue;
    const source = readFileSync(path, 'utf8');
    if (/\bsk_[a-zA-Z0-9_-]{20,}/.test(source)) flagged.push(name);
    if (/^(app|lib|components)\//.test(name) &&
      /ELEVENLABS_API_KEY|saveAudioFile|clearAudioCache|\/api\/audio\//.test(source)) flagged.push(name);
  }
  assert.deepEqual(flagged, [], 'Review credentials and retired server storage references: ' + flagged.join(', '));
});
