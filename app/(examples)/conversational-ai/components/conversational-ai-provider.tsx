'use client';

import { getAgents, type AgentSummary } from '@/app/actions/manage-agents';
import { useKey } from '@/components/key-provider';
import { createContext, ReactNode, useContext, useEffect, useState } from 'react';

interface ConversationalAIContextType {
  agents: AgentSummary[];
  error: string | null;
}

const ConversationalAIContext = createContext<ConversationalAIContextType | null>(null);

export function useConversationalAI() {
  const context = useContext(ConversationalAIContext);
  if (!context) {
    throw new Error('useConversationalAI must be used within a ConversationalAIProvider');
  }
  return context;
}

export default function ConversationalAIProvider({ children }: { children: ReactNode }) {
  const [revision] = useKey();
  const [catalog, setCatalog] = useState<(ConversationalAIContextType & { revision: string }) | null>(null);

  useEffect(() => {
    if (!revision) return;
    let active = true;
    getAgents().then(result => {
      if (!active) return;
      if (!result.ok) {
        setCatalog({ revision, agents: [], error: result.error });
        return;
      }
      const agents = [...result.value.agents].sort((a, b) => b.createdAtUnixSecs - a.createdAtUnixSecs);
      setCatalog({ revision, agents, error: null });
    }).catch(() => {
      if (active) setCatalog({ revision, agents: [], error: 'Could not load agents.' });
    });
    return () => { active = false; };
  }, [revision]);

  if (!revision || catalog?.revision !== revision) {
    return (
      <div className="container mx-auto p-6">
        <h1 className="mb-4 text-2xl font-bold">Conversational AI</h1>
        <p role="status">{revision ? 'Loading agents…' : 'Set your API key to load agents.'}</p>
      </div>
    );
  }
  return <ConversationalAIContext.Provider value={catalog}>{children}</ConversationalAIContext.Provider>;
}
