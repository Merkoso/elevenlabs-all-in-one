'use client';

import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { useKey } from '@/components/key-provider';
import { Separator } from '@/components/ui/separator';

import AgentSelector from './components/agent-selector';
import ConversationUI from './components/conversation-ui';
import { useConversationalAI } from './components/conversational-ai-provider';
import EmptyState from './components/empty-state';

export default function Page() {
  const { agents, error } = useConversationalAI();
  const [revision] = useKey();
  const params = useSearchParams();
  // Honor existing deep links, but keep new selections out of access logs and browser history.
  const [selection, setSelection] = useState(params.get('agent_id'));

  if (error) {
    return (
      <div className="container mx-auto p-6">
        <h1 className="mb-4 text-2xl font-bold">Conversational AI</h1>
        <p className="text-muted-foreground">Error loading agents: {error || 'Unknown error'}</p>
      </div>
    );
  }

  if (agents.length === 0) {
    return <EmptyState />;
  }

  const selected = agents.find(agent => agent.agentId === selection)?.agentId ?? agents[0].agentId;

  return (
    <div className="container mx-auto p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Conversational AI</h1>
          <p className="text-muted-foreground">Build life-like conversational agents</p>
        </div>
        <AgentSelector selectedAgent={selected} onChange={setSelection} />
      </div>

      <Separator className="mb-6" />

      <ConversationUI key={`${revision}:${selected}`} selectedAgent={selected} />
    </div>
  );
}
