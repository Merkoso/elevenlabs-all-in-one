'use client';

import { CalendarIcon } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import { useConversationalAI } from './conversational-ai-provider';

interface AgentSelectorProps {
  selectedAgent: string;
  onChange: (value: string) => void;
}

export default function AgentSelector({ selectedAgent, onChange }: AgentSelectorProps) {
  const { agents } = useConversationalAI();

  const formatDate = (unixTimestamp: number) => {
    const date = new Date(unixTimestamp * 1000);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const getSelectedAgentData = () => {
    return agents.find((a) => a.agentId === selectedAgent);
  };

  return (
    <Select value={selectedAgent || undefined} onValueChange={onChange}>
      <SelectTrigger className="w-64" aria-label="Select agent">
        {selectedAgent ? (
          <div className="flex flex-col items-start overflow-hidden">
            <div className="w-full truncate font-medium">{getSelectedAgentData()?.name}</div>
          </div>
        ) : (
          <SelectValue placeholder="Select an agent" />
        )}
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {agents.map((agent) => (
          <SelectItem key={agent.agentId} value={agent.agentId} className="py-2 pl-2 pr-6">
            <div className="flex flex-col">
              <div className="font-medium">{agent.name}</div>
              <div className="text-muted-foreground mt-1 flex items-center text-xs">
                <CalendarIcon className="mr-1 h-3 w-3" />
                <span>{formatDate(agent.createdAtUnixSecs)}</span>
              </div>
            </div>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
