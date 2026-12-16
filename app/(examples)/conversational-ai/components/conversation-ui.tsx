'use client';

import type { AgentDetails } from '@/app/actions/manage-agents';
import { useConversation } from '@elevenlabs/react';
import { AlertCircle, Info, Loader2, Mic, PhoneOff, Terminal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { getAgent, getConversationToken } from '@/app/actions/manage-agents';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

export default function ConversationUI({ selectedAgent }: { selectedAgent: string }) {
  const mounted = useRef(false);
  const [starting, setStarting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [agentDetails, setAgentDetails] = useState<AgentDetails | null>(null);
  const [isLoadingDetails, setIsLoadingDetails] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editablePrompt, setEditablePrompt] = useState<string>('');
  const [editableFirstMessage, setEditableFirstMessage] = useState<string>('');

  const conversation = useConversation({
    onConnect: () => toast.info('Connected to agent'),
    onDisconnect: () => toast.info('Disconnected from agent'),
    onError: () => toast.error('The call failed. Check your agent and microphone settings.'),
  });

  useEffect(() => {
    mounted.current = true;
    let active = true;
    setIsLoadingDetails(true);
    setLoadError(null);
    getAgent(selectedAgent)
      .then((result) => {
        if (!active) return;
        if (!result.ok) {
          setLoadError(result.error);
          return;
        }
        setAgentDetails(result.value);
        setEditablePrompt(result.value.prompt);
        setEditableFirstMessage(result.value.firstMessage);
      })
      .catch(() => {
        if (active) setLoadError('Unable to load agent details.');
      })
      .finally(() => {
        if (active) setIsLoadingDetails(false);
      });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [selectedAgent, attempt]);

  const startConversation = useCallback(async () => {
    if (starting) return;
    setStarting(true);
    try {
      const result = await getConversationToken(selectedAgent);
      if (!mounted.current) return;
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      // The WebRTC SDK acquires and releases its own microphone stream.
      await conversation.startSession({
        connectionType: 'webrtc',
        conversationToken: result.value.token,
        overrides: {
          agent: { prompt: { prompt: editablePrompt }, firstMessage: editableFirstMessage },
        },
      });
      // The SDK handles a connected session on unmount. Cover unmount during connection, too.
      if (!mounted.current) await conversation.endSession();
    } catch {
      if (mounted.current) toast.error('Unable to start the call. Check microphone permissions.');
    } finally {
      if (mounted.current) setStarting(false);
    }
  }, [conversation, selectedAgent, editablePrompt, editableFirstMessage, starting]);

  const stopConversation = useCallback(async () => {
    await conversation.endSession();
  }, [conversation]);

  if (isLoadingDetails) {
    return (
      <div className="flex flex-col items-center justify-center space-y-4 py-8">
        <Loader2 className="h-8 w-8 animate-spin" />
        <p className="text-muted-foreground">Loading agent details...</p>
      </div>
    );
  }

  if (loadError && !agentDetails) {
    return (
      <Alert variant="destructive" className="my-4">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Error Loading Agent</AlertTitle>
        <AlertDescription>{loadError}</AlertDescription>
        <Button
          variant="outline"
          size="sm"
          className="mt-4"
          onClick={() => setAttempt((previous) => previous + 1)}
        >
          Retry
        </Button>
      </Alert>
    );
  }

  if (!agentDetails) {
    return (
      <div className="flex flex-col items-center justify-center space-y-4 py-8">
        <AlertCircle className="text-muted-foreground h-8 w-8" />
        <p className="text-muted-foreground">No agent details available</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          Refresh Page
        </Button>
      </div>
    );
  }

  return (
    <>
      <div className="mb-6">
        <h3 className="text-xl font-bold">{agentDetails.name}</h3>
        {agentDetails.agentId && <p className="text-muted-foreground">{agentDetails.agentId}</p>}
      </div>

      {loadError && (
        <Alert variant="destructive" className="mb-4">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Warning</AlertTitle>
          <AlertDescription>Unable to load agent settings</AlertDescription>
        </Alert>
      )}

      <h2 className="mb-2 text-xl font-medium">Overrides</h2>

      <div className="mb-6">
        <div className="mb-2 flex items-center gap-2">
          <h4 className="font-medium">First Message</h4>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Info className="text-muted-foreground h-4 w-4 cursor-help" />
              </TooltipTrigger>
              <TooltipContent className="max-w-80">
                <p>The first message the agent will say when the conversation starts.</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        <Textarea
          value={editableFirstMessage}
          onChange={(e) => setEditableFirstMessage(e.target.value)}
          className="max-h-40 min-h-20 overflow-y-auto font-mono text-sm"
          placeholder="Enter first message..."
        />
      </div>

      <div className="mb-6">
        <div className="mb-2 flex items-center gap-2">
          <h4 className="font-medium">Agent Prompt</h4>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Info className="text-muted-foreground h-4 w-4 cursor-help" />
              </TooltipTrigger>
              <TooltipContent className="max-w-80">
                <p>
                  If the conversation fails, ensure prompt overrides are enabled for this agent in
                  the ElevenLabs security settings dashboard.
                </p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        <Textarea
          value={editablePrompt}
          onChange={(e) => setEditablePrompt(e.target.value)}
          className="max-h-80 min-h-32 overflow-y-auto font-mono text-sm"
          placeholder="Enter agent prompt..."
        />
      </div>

      <div className="flex flex-col items-center gap-4">
        <p className="text-muted-foreground text-center text-sm">
          Starting a call sends your microphone audio, overrides and SDK version to ElevenLabs
          via WebRTC. Calls may be recorded and billed. Browsers without audio sample-rate
          controls may load an audio processor from jsDelivr.
        </p>
        <Button
          onClick={conversation.status === 'connected' ? stopConversation : startConversation}
          disabled={starting || conversation.status === 'connecting'}
          variant={conversation.status === 'connected' ? 'secondary' : 'default'}
          className="cursor-pointer"
        >
          {conversation.status === 'connecting' ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Connecting...
            </>
          ) : conversation.status === 'connected' ? (
            <>
              <PhoneOff className="mr-2 h-4 w-4" />
              End Call
            </>
          ) : (
            <>
              <Mic className="mr-2 h-4 w-4" />
              Start Call
            </>
          )}
        </Button>

        <div className="mt-2 flex items-center gap-2">
          <p className="text-sm font-medium">
            Status: <span className="capitalize">{conversation.status}</span>
          </p>
          {conversation.status === 'connected' && (
            <p className="text-muted-foreground text-sm">
              {conversation.isSpeaking ? 'Agent is speaking' : 'Agent is listening'}
            </p>
          )}
        </div>
      </div>

      <Alert variant="default" className="mt-3">
        <Terminal className="h-4 w-4" />
        <AlertTitle>Troubleshooting</AlertTitle>
        <AlertDescription>
          If the conversation ends unexpectedly:
          <ul className="mt-1 list-disc pl-5">
            <li>
              Make sure System Prompt & First Message overrides are enabled for this agent in the
              agent security tab
            </li>
            <li>Check your microphone permissions are granted</li>
            <li>Try refreshing the page and connecting again</li>
          </ul>
        </AlertDescription>
      </Alert>
    </>
  );
}
