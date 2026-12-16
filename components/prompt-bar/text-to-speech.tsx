'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';

import { PromptBar } from '@/components/prompt-bar/base';
import { featuredVoices, useSpeechOptions } from '@/components/prompt-bar/text-to-models';
import { useSpeech } from '@/hooks/use-speech';
import { characterCount, estimateCredits, getModelCapabilities, TTS_MODELS } from '@/lib/models';
import { ttsSchema } from '@/lib/schemas';

export type TextToSpeechPromptProps = {
  onGenerateStart: (text: string) => string;
  onGenerateComplete: (id: string, text: string, audioUrl: string) => void;
};

const prompt = z.object({ text: z.string().min(1) });
const selectStyle = 'min-h-10 max-w-full rounded-lg border border-white/20 bg-zinc-900 px-2 text-sm text-white';

export function TextToSpeechPromptBar({ onGenerateStart, onGenerateComplete }: TextToSpeechPromptProps) {
  const [modelId, setModelId] = useState<string>(TTS_MODELS.V3);
  const [voiceId, setVoiceId] = useState(featuredVoices[0].voiceId);
  const [settings, setSettings] = useState({
    stability: 0.5, similarityBoost: 0.75, style: 0, speed: 1, useSpeakerBoost: false,
  });
  const [receipt, setReceipt] = useState('');
  const { models, model, voices, notice, expectedRevision, ready } = useSpeechOptions('tts', modelId);
  const caps = getModelCapabilities(modelId, model);
  const available = ready && voices.some(v => v.voiceId === voiceId);
  const { speak, isLoading } = useSpeech({
    onError: message => setReceipt(message),
    onSaved: (cost, id) => setReceipt(
      [cost == null ? 'Cost unavailable' : 'Reported character cost ' + cost, id && 'Request ' + id].filter(Boolean).join(' · ')
    ),
  });

  async function handleSubmit({ text }: { text: string }) {
    if (!available) throw Error(notice || 'Select an available voice.');
    const checked = ttsSchema.safeParse({ text, voiceId, modelId, model, ...settings });
    if (!checked.success) throw Error(checked.error.issues[0].message);
    const id = onGenerateStart(text);
    setReceipt('');
    const url = await speak(voiceId, { text, modelId, model, expectedRevision, voiceSettings: settings });
    if (!url) throw Error('No audio received. Check the message below.');
    onGenerateComplete(id, text, url);
    toast.success('Generated speech');
  }

  function range(name: 'stability' | 'similarityBoost' | 'style' | 'speed', label: string, step = 0.01) {
    return (
      <label className="grid gap-1">
        {label} {name === 'speed' ? settings[name].toFixed(2) + '×' : Math.round(settings[name] * 100) + '%'}
        <input type="range" min={name === 'speed' ? 0.7 : 0} max={name === 'speed' ? 1.2 : 1}
          value={settings[name]} step={step} onChange={event => setSettings({ ...settings, [name]: Number(event.target.value) })} />
      </label>
    );
  }

  return (
    <PromptBar
      schema={prompt} defaultValues={{ text: '' }} promptFieldName="text"
      placeholder="Enter text to convert to speech…" submitTooltip="Generate speech"
      isLoading={isLoading} onSubmit={handleSubmit}
      leftControls={({ form }) => {
        const text = form.watch('text');
        const credits = estimateCredits(text, modelId, model);
        return (
          <fieldset disabled={isLoading} className="min-w-0 space-y-3 px-2 text-sm text-zinc-200">
            <div className="flex flex-wrap gap-2">
              <select aria-label="Voice" className={selectStyle} value={voiceId} onChange={event => setVoiceId(event.target.value)}>
                {!voices.some(v => v.voiceId === voiceId) && <option value={voiceId} disabled>Select an available voice</option>}
                {voices.map(v => <option key={v.voiceId} value={v.voiceId}>{v.name}</option>)}
              </select>
              <select aria-label="Model" className={selectStyle} value={modelId} onChange={event => setModelId(event.target.value)}>
                {!model && <option value={modelId} disabled>{modelId} (unavailable)</option>}
                {models.map(m => <option key={m.model_id} value={m.model_id}>{m.name}</option>)}
              </select>
            </div>
            {notice && <p className="text-amber-200">{notice}</p>}
            <details>
              <summary className="cursor-pointer">Voice settings</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {caps.stability && range('stability', 'Stability', caps.stabilityStep)}
                {caps.similarity && range('similarityBoost', 'Similarity')}
                {caps.speed && range('speed', 'Speed')}
                {caps.style && range('style', 'Style')}
                {caps.speakerBoost && <label><input type="checkbox" checked={settings.useSpeakerBoost}
                  onChange={event => setSettings({ ...settings, useSpeakerBoost: event.target.checked })} /> Speaker boost</label>}
              </div>
            </details>
            <p>{characterCount(text)} / {caps.maxCharacters ?? '?'} characters · {credits == null ? 'Cost unknown' : `About ${credits} credits`}</p>
            {receipt && <p role="status" className="break-all">{receipt}</p>}
          </fieldset>
        );
      }}
    />
  );
}
