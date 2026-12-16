import { keyRevision, updateKey } from '@/lib/server/api-key';
import { Err } from '@/types';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET() {
  return Response.json({ revision: await keyRevision() }, { headers });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (!origin || (site && site !== 'same-origin')) return false;
  try {
    const url = new URL(origin);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return url.origin === origin && url.host === request.headers.get('host')?.toLowerCase() &&
      (url.protocol === 'https:' || (loopback && url.protocol === 'http:'));
  } catch {
    return false;
  }
}

// A server action can serialize arguments into the development Flight debug stream.
// Use an explicit same-origin JSON endpoint so the plaintext never enters that stream.
export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return Response.json(Err('Use HTTPS or localhost on a trusted host.'), { status: 403, headers });
  }
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return Response.json(Err('Expected a JSON request.'), { status: 415, headers });
  }
  try {
    const reader = request.body?.getReader();
    if (!reader) throw new Error();
    const decoder = new TextDecoder();
    let size = 0;
    let body = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return Response.json(Err('Key input is too large.'), { status: 413, headers });
      }
      body += decoder.decode(value, { stream: true });
    }
    const { key } = JSON.parse(body + decoder.decode());
    const result = await updateKey(key);
    return Response.json(result, { status: result.ok ? 200 : 400, headers });
  } catch {
    return Response.json(Err('Unable to process the API key.'), { status: 400, headers });
  }
}
