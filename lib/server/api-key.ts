import 'server-only';

import { randomUUID } from 'node:crypto';
import { getIronSession } from 'iron-session';
import { cookies } from 'next/headers';

import { env } from '@/env.mjs';
import { Err, Ok, Result } from '@/types';

interface KeySession {
  apiKey?: string;
  // A non-secret change marker lets clients refresh when one key replaces another.
  revision?: string;
}

const sessionUnavailable = 'API key storage unavailable. The host must configure a private IRON_SESSION_SECRET_KEY of at least 32 characters.';

async function openSession() {
  const password = env.IRON_SESSION_SECRET_KEY;
  if (!password || password.trim().length < 32) throw new Error(sessionUnavailable);
  return getIronSession<KeySession>(await cookies(), {
    password,
    cookieName: 'elevenlabs-session',
    ttl: 14 * 24 * 60 * 60,
    cookieOptions: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
    },
  });
}

function isKey(value: unknown): value is string {
  return typeof value === 'string' && /^[!-~]{1,512}$/.test(value);
}

// Keep this out of every 'use server' module: raw credentials must never be RPC results.
export async function getApiKey(): Promise<Result<string | null>> {
  try {
    const { apiKey } = await openSession();
    return Ok(isKey(apiKey) ? apiKey : null);
  } catch {
    return Err(sessionUnavailable);
  }
}

export async function keyRevision(): Promise<string | null> {
  try {
    const { apiKey, revision } = await openSession();
    return isKey(apiKey) ? revision ?? 'legacy' : null;
  } catch {
    return null;
  }
}

export async function updateKey(key: string | null): Promise<Result<string | null>> {
  if (key !== null && !isKey(key)) return Err('Enter an API key without spaces or line breaks.');
  try {
    const session = await openSession();
    if (key === null) {
      session.destroy();
      return Ok(null);
    }
    session.apiKey = key;
    session.revision = randomUUID();
    await session.save();
    return Ok(session.revision);
  } catch {
    return Err(sessionUnavailable);
  }
}
