'use server';

import { getElevenLabsClient, handleError } from '@/app/actions/utils';
import { Err, Ok, Result } from '@/types';

export async function getSubscriptionInfo(): Promise<Result<{
  tier: string;
  characterCount: number;
  characterLimit: number;
  resetDate: string;
}>> {
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);
  try {
    const sub = await clientResult.value.user.subscription.get();
    return Ok({
      tier: sub.tier || 'unknown',
      characterCount: sub.characterCount || 0,
      characterLimit: sub.characterLimit || 0,
      resetDate: sub.nextCharacterCountResetUnix
        ? new Date(sub.nextCharacterCountResetUnix * 1000).toLocaleDateString()
        : 'N/A',
    });
  } catch (error) {
    return handleError(error, 'subscription retrieval');
  }
}
