'use client';

import { useState, useCallback, useRef } from 'react';

import { generateSpeechWorkbench } from '@/app/actions/create-speech-workbench';
import type { SpeechRequest } from '@/app/actions/create-speech';
import { DEFAULT_OUTPUT_FORMAT } from '@/lib/models';
import { submitRender } from '@/lib/render-queue';

type UseSpeechOptions = {
  onError?: (error: string) => void;
  onSaved?: (cost: number | null, requestId: string | null) => void;
};

export function useSpeech(options: UseSpeechOptions = {}) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const blockedUntil = useRef(0);

  const speak = useCallback(
    async (voiceId: string, request: SpeechRequest): Promise<string | null> => {
      if (busy.current) return null;
      busy.current = true;
      setIsLoading(true);
      setError(null);
      try {
        if (Date.now() < blockedUntil.current) throw Error('Wait for the rate limit to reset.');
        const { voiceSettings, ...rest } = request;
        const { item, saved, blob } = await submitRender({
          type: 'tts', text: request.text, voiceId, voiceName: voiceId,
          modelId: request.modelId, seed: request.seed ?? null,
          stability: voiceSettings?.stability ?? 0.5, similarityBoost: voiceSettings?.similarityBoost ?? 0.75,
          speed: voiceSettings?.speed ?? 1, style: voiceSettings?.style ?? 0,
          useSpeakerBoost: voiceSettings?.useSpeakerBoost ?? false,
          cloneStrength: voiceSettings?.cloneStrength,
          outputFormat: request.outputFormat ?? DEFAULT_OUTPUT_FORMAT,
          applyTextNormalization: request.applyTextNormalization ?? 'auto',
          languageCode: request.languageCode, pronunciationDictionaryLocators: request.pronunciationDictionaryLocators,
        }, () => generateSpeechWorkbench({ ...rest, ...voiceSettings, voiceId }),
        (_, delay) => { if (delay) blockedUntil.current = Date.now() + delay; });
        if (!saved) options.onError?.('Could not save this take. Download it before leaving.');
        else options.onSaved?.(item.characterCost, item.requestId);
        return URL.createObjectURL(blob);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Generation failed. Check History.';
        setError(message);
        options.onError?.(message);
        return null;
      } finally {
        busy.current = false;
        setIsLoading(false);
      }
    },
    [options]
  );

  return { speak, isLoading, error };
}
