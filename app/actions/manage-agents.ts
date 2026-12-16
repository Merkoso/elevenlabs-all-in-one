'use server';

import type {
  AgentSummaryResponseModel,
  ConversationSignedUrlResponseModel,
  conversationalAi,
} from '@elevenlabs/elevenlabs-js/api';

import { getElevenLabsClient, handleError } from '@/app/actions/utils';
import { getApiKey } from '@/lib/server/api-key';
import { providerFetch } from '@/lib/server/provider-fetch';
import { Err, Ok, Result } from '@/types';

export type AgentSummary = Pick<AgentSummaryResponseModel, 'agentId' | 'name' | 'createdAtUnixSecs'>;
export type AgentDetails = { agentId: string; name: string; prompt: string; firstMessage: string };

function validAgentId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(value);
}

export async function getAgentSignedUrl(
  request: conversationalAi.ConversationsGetSignedUrlRequest
): Promise<Result<ConversationSignedUrlResponseModel>> {
  if (!validAgentId(request?.agentId)) return Err('Invalid agent ID.');
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  try {
    const { signedUrl } = await clientResult.value.conversationalAi.conversations.getSignedUrl(request);
    return Ok({ signedUrl });
  } catch (error) {
    return handleError(error, 'agent signed URL retrieval');
  }
}

export async function getAgents(): Promise<Result<{ agents: AgentSummary[] }>> {
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  try {
    const { agents } = await clientResult.value.conversationalAi.agents.list();
    return Ok({
      agents: agents.map(({ agentId, name, createdAtUnixSecs }) => ({ agentId, name, createdAtUnixSecs })),
    });
  } catch (error) {
    return handleError(error, 'agent retrieval');
  }
}

export async function getAgent(agentId: string): Promise<Result<AgentDetails>> {
  if (!validAgentId(agentId)) return Err('Invalid agent ID.');
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  try {
    // Don't serialize phone numbers, access lists, workflow credentials or tool configuration.
    const { name, conversationConfig } = await clientResult.value.conversationalAi.agents.get(agentId);
    return Ok({
      agentId,
      name,
      prompt: conversationConfig.agent?.prompt?.prompt ?? '',
      firstMessage: conversationConfig.agent?.firstMessage ?? '',
    });
  } catch (error) {
    return handleError(error, 'agent retrieval');
  }
}

export async function getConversationToken(agentId: string): Promise<Result<{ token: string }>> {
  if (!validAgentId(agentId)) return Err('Invalid agent ID.');
  const key = await getApiKey();
  if (!key.ok) return key;
  if (!key.value) return Err('Set your ElevenLabs API key to start a conversation.');
  try {
    const url = new URL('https://api.elevenlabs.io/v1/convai/conversation/token');
    url.searchParams.set('agent_id', agentId);
    const response = await providerFetch(url, { headers: { 'xi-api-key': key.value } });
    if (!response.ok) return handleError({ statusCode: response.status }, 'conversation access');
    const { token } = await response.json();
    if (typeof token !== 'string' || !token || token === key.value) return Err('Invalid conversation token.');
    return Ok({ token });
  } catch (error) {
    return handleError(error, 'conversation access');
  }
}
