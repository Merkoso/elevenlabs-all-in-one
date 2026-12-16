import { Metadata } from 'next';

import ConversationalAIProvider from '@/app/(examples)/conversational-ai/components/conversational-ai-provider';

export const metadata: Metadata = {
  title: 'Conversational AI',
  description: 'Build life-like conversational agents with ElevenLabs',
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <ConversationalAIProvider>{children}</ConversationalAIProvider>;
}
