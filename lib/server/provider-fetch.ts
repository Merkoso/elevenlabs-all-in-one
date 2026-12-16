import 'server-only';

// Credentials must never be forwarded to redirects or persisted in Next's fetch cache.
// The SDK clears its own timeout after headers. Keep this deadline through body reads.
export const providerFetch: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== 'https://api.elevenlabs.io') throw new Error('Invalid provider URL');
  const timeout = AbortSignal.timeout(init?.method === 'POST' ? 240_000 : 30_000);
  return fetch(input, {
    ...init,
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
};
