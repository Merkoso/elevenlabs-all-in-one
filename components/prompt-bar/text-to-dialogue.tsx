'use client';

import { PlusIcon, TrashIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { createDialogueWorkbench } from '@/app/actions/create-dialogue-workbench';
import { featuredVoices, useSpeechOptions } from '@/components/prompt-bar/text-to-models';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { type ClientHistoryItem } from '@/lib/client-db';
import { characterCount, estimateCredits, getModelCapabilities, TTS_MODELS } from '@/lib/models';
import { submitRender } from '@/lib/render-queue';
import { dialogueSchema } from '@/lib/schemas';

export type TextToDialoguePromptProps = {
  onGenerateStart: () => void;
  onGenerateComplete: (id: string, audioUrl: string, item: ClientHistoryItem, saved: boolean) => void;
};

const selectStyle = 'min-h-10 max-w-full rounded-lg border border-white/20 bg-zinc-900 px-2 text-sm text-white';

export function TextToDialoguePromptBar({ onGenerateStart, onGenerateComplete }: TextToDialoguePromptProps) {
  const [modelId, setModelId] = useState<string>(TTS_MODELS.V3);
  const [seed, setSeed] = useState('');
  const [budget, setBudget] = useState('');
  const [inputs, setInputs] = useState(() => featuredVoices.slice(0, 2).map(({ voiceId }) => ({ voiceId, text: '' })));
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const retryAt = useRef(0);
  const { models, model, voices, notice, expectedRevision, ready } = useSpeechOptions('dialogue', modelId);
  const combined = inputs.map(i => i.text).join('');
  const count = characterCount(combined);
  const max = getModelCapabilities(modelId, model).maxDialogueCharacters;
  const estimate = estimateCredits(combined, modelId, model);
  const exceedsBudget = budget !== '' && (estimate == null || !Number.isSafeInteger(Number(budget)) ||
    Number(budget) <= 0 || estimate > Number(budget));
  const invalid = exceedsBudget || count > max || inputs.some(i => !i.text.trim() || !voices.some(v => v.voiceId === i.voiceId));

  async function generate() {
    if (pending.current || invalid || !ready) return;
    if (retryAt.current > Date.now()) {
      toast.error(`Wait ${Math.ceil((retryAt.current - Date.now()) / 1000)} seconds before generating again.`);
      return;
    }
    const checked = dialogueSchema.safeParse({
      inputs, modelId, model, expectedRevision, seed: seed === '' ? undefined : Number(seed), withTimestamps: true,
    });
    if (!checked.success) {
      toast.error(checked.error.issues[0].message);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      onGenerateStart();
      const { item, saved, blob } = await submitRender({
        type: 'dialogue', text: inputs.map(i => i.text).join('\n'), dialogueLines: inputs,
        voiceId: inputs[0].voiceId, modelId, seed: checked.data.seed ?? null,
        voiceName: [...new Set(inputs.map(i => voices.find(v => v.voiceId === i.voiceId)?.name ?? i.voiceId))].join(', '),
        stability: 0.5, similarityBoost: 0.75, style: 0, speed: 1, useSpeakerBoost: false,
        outputFormat: checked.data.outputFormat, applyTextNormalization: 'auto',
      }, () => createDialogueWorkbench(checked.data), (_, delay) => {
        if (delay) retryAt.current = Date.now() + delay;
      });
      onGenerateComplete(item.id, URL.createObjectURL(blob), item, saved);
      if (!saved) toast.error('Browser storage failed. Download this dialogue now.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Generation interrupted. Check History.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-4"
      onSubmit={event => { event.preventDefault(); void generate(); }}>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">Model
            <select className={selectStyle} value={modelId} onChange={event => setModelId(event.target.value)}>
              {!model && <option value={modelId} disabled>{modelId} (unavailable)</option>}
              {models.map(m => <option key={m.model_id} value={m.model_id}>{m.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Seed (optional)
            <input className={selectStyle} type="number" min={0} step={1} max={4294967295}
              value={seed} placeholder="Random" onChange={event => setSeed(event.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">Estimated credit limit
            <input className={selectStyle} type="number" min={1} step={1} value={budget} placeholder="Optional"
              onChange={event => setBudget(event.target.value)} />
          </label>
        </div>
        {notice && <p role="status" className="text-sm text-amber-200">{notice}</p>}
        {inputs.map((input, index) => {
          const update = (patch: Partial<typeof input>) => setInputs(lines =>
            lines.map((line, i) => index === i ? { ...line, ...patch } : line));
          return (
            <div className="space-y-2" key={index}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  Line {index + 1}
                  <select className={selectStyle} value={input.voiceId} aria-label={`Voice for line ${index + 1}`}
                    onChange={event => update({ voiceId: event.target.value })}>
                    {!voices.some(v => v.voiceId === input.voiceId) &&
                      <option value={input.voiceId} disabled>Select an available voice</option>}
                    {voices.map(v => <option key={v.voiceId} value={v.voiceId}>{v.name}</option>)}
                  </select>
                </label>
                {inputs.length > 1 && <Button variant="ghost" type="button" aria-label={`Remove line ${index + 1}`}
                  onClick={() => setInputs(lines => lines.filter((_, i) => i !== index))}>
                  <TrashIcon size={16} />
                </Button>}
              </div>
              <Textarea rows={2} placeholder="Enter dialogue…" aria-label={`Text for line ${index + 1}`}
                required value={input.text} onChange={event => update({ text: event.target.value })} />
            </div>
          );
        })}
        <Button type="button" variant="outline"
          onClick={() => setInputs(lines => [...lines, { text: '', voiceId: voices[0].voiceId }])}>
          <PlusIcon size={14} /> Add line
        </Button>
        <p aria-live="polite" className={count > max ? 'text-sm text-red-300' : 'text-sm text-zinc-300'}>
          {count} / {max} characters across all lines · Up to 10 voices · {estimate == null ? 'Cost unknown' : `About ${estimate} credits`}.
          {' '}Plan and voice charges may vary. A fixed seed does not guarantee identical audio.
        </p>
        {exceedsBudget && <p role="alert" className="text-sm text-amber-200">
          Use a positive limit that covers the estimate. Unknown estimates cannot be checked.
        </p>}
        <Button type="submit" disabled={busy || invalid || !ready}>
          {busy ? 'Generating…' : 'Generate dialogue'}
        </Button>
      </fieldset>
    </form>
  );
}
