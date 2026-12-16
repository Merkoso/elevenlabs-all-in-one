'use server';

import { generateSpeechWorkbench, type TtsWorkbenchRequest } from './create-speech-workbench';

type VoiceKeys = 'stability' | 'similarityBoost' | 'style' | 'speed' | 'useSpeakerBoost' | 'cloneStrength';
export type SpeechRequest = Omit<TtsWorkbenchRequest, 'voiceId' | VoiceKeys> & {
  voiceSettings?: Pick<TtsWorkbenchRequest, VoiceKeys>;
};

// Preserve the legacy data URL contract while using the same single-shot POST.
export async function generateSpeech(voiceId: string, { voiceSettings, ...request }: SpeechRequest) {
  const result = await generateSpeechWorkbench({ ...request, ...voiceSettings, voiceId });
  if (!result.ok) return result;
  const format = result.value.filename.split('.').pop();
  const type = format === 'mp3' ? 'audio/mpeg' : format === 'opus' ? 'audio/ogg' : 'audio/' + format;
  return {
    ok: true as const,
    value: { ...result.value, audioBase64: `data:${type};base64,${result.value.audioBase64}` },
  };
}
