'use client';

import { useEffect, useState } from 'react';
import { getModels } from '@/app/actions/manage-models';
import { getVoices } from '@/app/actions/manage-voices';
import { useKey } from '@/components/key-provider';
import { DEFAULT_MODELS, getModelCapabilities, type ElevenLabsModel } from '@/lib/models';

export const featuredVoices = [
  { voiceId: 'EkK5I93UQWFDigLMpZcX', name: 'James' },
  { voiceId: 'RILOU7YmBhvwJGDGjNmP', name: 'Jane' },
  { voiceId: 'NFG5qt843uXKj4pFvR7C', name: 'Adam' },
  { voiceId: '56AoDkrOh6qfVPDXZ7Pt', name: 'Cassidy' },
  { voiceId: 'cgSgspJ2msm6clMCkdW9', name: 'Hope' },
  { voiceId: 'UgBBYS2sOqTuMpoF3BR0', name: 'Mark' },
];

export function useSpeechOptions(kind: 'tts' | 'dialogue', modelId: string) {
  const [revision] = useKey();
  const [catalog, setCatalog] = useState<{
    revision: string;
    models?: ElevenLabsModel[];
    voices?: typeof featuredVoices;
  }>();
  useEffect(() => {
    if (!revision) return;
    let active = true;
    Promise.allSettled([getModels(), getVoices()]).then(([models, voices]) => {
      if (!active) return;
      setCatalog({
        revision,
        models: models.status === 'fulfilled' && models.value.ok ? models.value.value : undefined,
        voices: voices.status === 'fulfilled' && voices.value.ok ? voices.value.value.voices.map(
          ({ voiceId, name }) => ({ voiceId, name: name ?? voiceId })
        ) : undefined,
      });
    });
    return () => { active = false; };
  }, [revision]);

  const current = revision && revision === catalog?.revision ? catalog : undefined;
  const models = (current?.models ?? DEFAULT_MODELS).filter(m => getModelCapabilities(m.model_id, m)[kind]);
  const model = models.find(m => m.model_id === modelId);
  const voices = current?.voices?.length ? current.voices : featuredVoices;
  const notice = !revision ? 'Connect your ElevenLabs key to generate.'
    : !current ? 'Checking model and voice access…'
    : !model ? 'Your model is unavailable. Select another model.'
    : !current.models || !current.voices?.length ? 'Using fallback options. Model or voice access is unverified.' : '';
  return { voices, models, model, notice, expectedRevision: revision ?? undefined, ready: Boolean(current && model) };
}
