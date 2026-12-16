'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Plus, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { generateSpeechWorkbench } from '@/app/actions/create-speech-workbench';
import { recoverHistory } from '@/app/actions/recover-history';
import { deleteJobLocal, getJobsLocal, saveJobLocal } from '@/lib/client-db';
import { downloadBlob } from '@/lib/render-queue';
import { getModelCapabilities } from '@/lib/models';
import {
  type LongformJob, type Segment, type SplitMode, checkLongformJob, editSegment, MAX_SEGMENT,
  MAX_SOURCE, newLongformJob, replaceSegment, segmentState, selectedTake, splitModes, unresolved
} from '@/lib/longform';
import {
  type LongformSettings, type PendingSave, type Recording, type Scope,
  checkCredits, planLongform, receivedTake, retryUntil, runLongform, settingsChanges, snapshotVoice
} from '@/lib/longform-queue';
import { ExportControls, TakeEditor } from './longform-audio';

type Props = {
  settings: LongformSettings;
  voiceName: string;
  projectId: string | null;
  disabled: boolean;
  hidden?: boolean;
  initialText?: string;
  initialJobId?: string | null;
  transferId?: number;
  creditLimit?: string;
  onCreditLimitChange?: (next: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onDraftChange?: (dirty: boolean) => void;
  onSaved?: () => void;
  onApiError?: (error: string) => void;
};

const field = 'rounded-md border bg-zinc-900 p-2 min-w-0 text-sm';
const primary = 'bg-purple-600 text-white hover:bg-purple-700';
const cooldown = 'workbench:cooldown';

async function locked(key: string, run: () => Promise<void>) {
  if (!navigator.locks) return run();
  return navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) throw Error('This queue is already running. Check other tabs and refresh.');
    await run();
  });
}

function estimate(n: number | null) {
  return n == null ? 'credit cost unknown' : 'about ' + n + ' credits';
}

async function preflight() {
  if (!navigator.onLine) throw Error('Offline. Queue paused before the next request.');
  if (Number(localStorage.getItem(cooldown)) > Date.now()) throw Error('Rate limited. Wait before continuing.');
  const storage = await navigator.storage?.estimate?.();
  if (storage?.quota != null && storage.usage != null && storage.quota - storage.usage < 25 * 1024 * 1024) {
    throw Error('Low browser storage. Export a backup and free space before generating.');
  }
}

function Plan({ job, settings, cap }: { job: LongformJob; settings: LongformSettings; cap: number }) {
  try {
    const plan = planLongform(job, settings, 'missing', cap);
    return <p className="text-xs text-zinc-400">
      {plan.indexes.length} of {plan.remaining} missing · {plan.units} characters · {estimate(plan.credits)}
      {plan.remaining > 0 && !plan.indexes.length && '. Raise the cap for the next segment.'}
    </p>;
  } catch (e) {
    return <p role="alert" className="text-xs">{e instanceof Error && e.message}</p>;
  }
}

function Report({ job }: { job: LongformJob }) {
  const all = job.segments.flatMap(s => [...s.takes, ...s.attempts]);
  const missing = all.filter(t => t.cost == null).length;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer">Request log · reported cost {all.reduce((n,t) => n + (t.cost ?? 0), 0)}
        {missing ? ' · ' + missing + ' unknown' : ''}</summary>
      <ol className="mt-2 max-h-36 space-y-1 overflow-y-auto break-all">
        {job.segments.map((s, i) => [...s.takes, ...s.attempts].map((t,j) =>
          <li key={i + '-' + j}>#{i+1} · {'state' in t ? t.state : 'saved'} · {t.modelId} · cost {t.cost ?? 'unknown'} · ID {t.requestId ?? 'unavailable'}</li>))}
      </ol>
    </details>
  );
}

export function LongformStudio({
  settings, voiceName, projectId, disabled, hidden = false, initialText = '', initialJobId, transferId,
  creditLimit, onCreditLimitChange, onBusyChange, onDraftChange, onSaved, onApiError
}: Props) {
  const caps = getModelCapabilities(settings.modelId, settings.model);
  const [jobs, setJobs] = useState<LongformJob[]>([]);
  const [active, setActive] = useState('');
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<SplitMode>('smart');
  const [length, setLength] = useState(1000);
  const [cap, setCap] = useState(5000);
  const [localLimit, setLocalLimit] = useState('');
  const creditInput = creditLimit ?? localLimit;
  const budget = creditInput === '' ? undefined : Number(creditInput);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<PendingSave | null>(null);
  const [undo, setUndo] = useState<{ index: number; before: Segment }>();
  const [ready, setReady] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const stop = useRef(false);
  const running = useRef(false);
  const transfer = useRef<number | null>(null);
  const context = useRef<string | undefined>(undefined);
  const editor = useRef<HTMLElement>(null);

  const project = projectId ?? '';
  const available = jobs.filter(j => j.projectId === projectId);
  const job = available.find(j => j.id === active);
  const segment = job?.segments[index];
  const draftKey = job ? job.id + '/' + index : 'new/' + project;
  const draft = drafts[draftKey] ?? segment?.text ?? '';
  const dirty = segment && draft !== segment.text;
  const attempt = segment && unresolved(segment);
  const lockedUI = !!busy || !!pending || !ready;
  const limit = Math.min(MAX_SEGMENT, caps.maxCharacters ?? MAX_SEGMENT);
  const unsavedEdit = job && Object.keys(drafts).some(k => k.startsWith(job.id + '/'));
  const paidDisabled = disabled || !caps.tts || !settings.voiceId || !!unsavedEdit;
  const draftPresent = Object.keys(drafts).length > 0;
  const inFlight = !!busy || !!pending;
  useEffect(() => { onBusyChange?.(inFlight); }, [onBusyChange, inFlight]);
  useEffect(() => { onDraftChange?.(draftPresent); }, [onDraftChange, draftPresent]);

  function writeDraft(text?: string) {
    setDrafts(prev => {
      const next = { ...prev };
      if (text == null || text === (segment?.text ?? '')) delete next[draftKey];
      else next[draftKey] = text;
      return next;
    });
  }

  useEffect(() => {
    if (!draftPresent && !busy && !pending) return;
    function protect(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [draftPresent, busy, pending]);

  useEffect(() => {
    if (hidden) {
      stop.current = true;
      editor.current?.querySelectorAll('audio').forEach(audio => audio.pause());
    }
    return () => { stop.current = true; };
  }, [hidden, project]);

  // Load on an explicit refresh, project change or incoming handoff. Never
  // replace a local edit with a background tab's newer revision.
  const loadingKey = project + '/' + (transferId ?? 0) + '/' + refresh;
  useEffect(() => {
    if (hidden || running.current || pending || context.current === loadingKey) return;
    let cancelled = false;
    setReady(false);
    setError('');
    void getJobsLocal('longform').then(rows => {
      if (cancelled) return;
      const valid = rows.filter(checkLongformJob).sort((a,b) => b.updatedAt - a.updatedAt);
      const list = valid.filter(j => j.projectId === projectId);
      const incoming = transfer.current !== (transferId ?? 0);
      const target = list.find(j => j.id === initialJobId);
      const open = incoming && target ? target : incoming && initialText && transferId ? undefined : list[0];
      if (incoming && initialText && !open) {
        const key = 'new/' + project;
        if (!drafts[key] || drafts[key] === initialText || confirm('Replace the unsaved new script with the incoming text?')) {
          setDrafts(prev => ({ ...prev, [key]: initialText }));
        }
      }
      if (valid.length < rows.length) setError('Some saved scripts failed validation. They were left untouched.');
      if (incoming && initialJobId && !target) setError('Script unavailable in this project. Check the original workspace.');
      setJobs(valid);
      setActive(open?.id ?? '');
      setIndex(Math.max(0, open?.segments.findIndex(s => !!unresolved(s) || (!!s.text.trim() && !selectedTake(s))) ?? 0));
      setUndo(undefined);
      setTitle('');
      setNotice('');
      setReady(true);
      context.current = loadingKey;
      transfer.current = transferId ?? 0;
    }).catch(() => {
      if (!cancelled) setError('Cannot open browser storage. No paid requests will be sent.');
    });
    return () => { cancelled = true; };
  }, [hidden, project, projectId, loadingKey, transferId, initialText, initialJobId, pending, busy, drafts]);

  const save = useCallback(async (next: LongformJob, recording?: Recording) => {
    const saved = await saveJobLocal(next, recording);
    setJobs(prev => [saved, ...prev.filter(j => j.id !== saved.id)]);
    return saved;
  }, []);

  async function task(label: string, work: () => Promise<void>, id = job?.id) {
    if (running.current) return;
    running.current = true;
    stop.current = false;
    setBusy(label);
    setError('');
    setNotice('');
    try {
      if (id) await locked('workbench:longform:' + id, work);
      else await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Operation stopped. Refresh the script before continuing.');
    } finally {
      running.current = false;
      setBusy('');
    }
  }

  function open(id: string) {
    setActive(id);
    setIndex(0);
    setUndo(undefined);
    setNotice('');
    setError('');
  }

  function split() {
    void task('Saving…', async () => {
      if (available.some(j => j.source === draft) &&
          !confirm('This script already exists. Save another copy with an empty queue?')) return;
      if (length < 1 || !Number.isInteger(length)) throw Error('Choose a positive whole number.');
      const created = newLongformJob(draft, title, mode, Math.min(length, limit), projectId, snapshotVoice(settings, voiceName));
      await save(created);
      writeDraft();
      open(created.id);
      setTitle('');
    });
  }

  function change(next: Segment) {
    if (!job || !segment) return;
    void task('Saving…', async () => {
      await save(replaceSegment(job, index, next));
      setUndo({ index, before: segment });
      writeDraft();
    });
  }

  function generate(scope: Scope) {
    if (!job || paidDisabled) return;
    void task('Checking…', async () => {
      const plan = planLongform(job, settings, scope, cap);
      if (!plan.indexes.length) throw Error('Nothing eligible within the cap. Check unresolved requests or adjust the cap.');
      checkCredits(budget, plan.credits);
      if (retryUntil(job) > Date.now()) throw Error('Rate limited until ' + new Date(retryUntil(job)).toLocaleTimeString());
      const retry = scope !== 'missing' && !!unresolved(job.segments[scope]);
      const changes = settingsChanges(job, settings).map(key => key === 'voiceId' ? 'voice' :
        key === 'modelId' ? 'model' : key === 'pronunciationDictionaryLocators' ? 'pronunciation dictionary' :
        key === 'canStitch' ? 'provider history' : key.replace(/[A-Z]/g, c => ' ' + c.toLowerCase()));
      const text = [
        retry ? 'The previous attempt may have been billed. This is a new paid request.' : 'Send to ElevenLabs for paid generation?',
        ...(changes.length ? ['Settings differ from the script or existing takes (' + changes.join(', ') + '). Continue with the current settings?'] : []),
        voiceName + ' · ' + settings.modelId + ' · seed ' + (settings.seed ?? 'automatic') + ' · ' + plan.indexes.length + ' request(s)',
        plan.units + ' input characters · ' + estimate(plan.credits) + '. Actual cost may differ.',
        'Neighboring text or request IDs may be sent for context. Completed takes are kept.'
      ].join('\n');
      if (!confirm(text)) return;
      setUndo(undefined);
      await locked('workbench:paid-render', async () => {
        try {
          await runLongform(job, {
            settings, voiceName, scope, cap, creditLimit: budget, approvedRetry: retry, beforeSubmit: preflight,
            stopped: () => stop.current, save, send: generateSpeechWorkbench,
            progress: i => { setIndex(i); setBusy('Generating segment ' + (i + 1)); },
            received: setPending,
            rateLimited: until => {
              try { localStorage.setItem(cooldown, String(until)); } catch { /* Also persisted on the job. */ }
            }
          });
          setNotice(stop.current ? 'Paused. Saved takes are kept.' : 'Batch saved. Review the selected takes before export.');
        } catch (e) {
          if (e instanceof Error) onApiError?.(e.message);
          throw e;
        } finally { onSaved?.(); }
      });
    });
  }

  async function commit(result: PendingSave) {
    setPending(result);
    await save(result.job, result.result);
    setPending(null);
    setUndo(undefined);
    onSaved?.();
    setNotice('Take saved. Check it by ear before export.');
  }

  function recover() {
    if (!job || !attempt || !confirm('Search your latest 30 ElevenLabs history entries? This requires history read access. No new audio will be generated.')) return;
    void task('Checking history…', async () => {
      const result = await recoverHistory({
        requestId: attempt.requestId, text: attempt.text, voiceId: attempt.voiceId,
        modelId: attempt.modelId, submittedAt: attempt.at
      });
      if (!result.ok) throw Error(result.error);
      const data = result.value;
      if (data.matchedBy === 'metadata' &&
          !confirm('Possible match by text, voice, model and time only. Import this take from ' + new Date(data.createdAt).toLocaleString() + '?')) return;
      await commit(receivedTake(job, index, {
        ...data, id: crypto.randomUUID(), characterCost: attempt.cost, processingTimeMs: 0
      }));
    });
  }

  function remove() {
    if (!job || !confirm('Remove this script and its edit history? Audio stays in History and may become eligible for cleanup.')) return;
    void task('Removing…', async () => {
      await deleteJobLocal(job.id, job.revision);
      setJobs(prev => prev.filter(j => j.id !== job.id));
      open('');
    });
  }

  return (
    <section ref={editor} hidden={hidden} aria-label="Long-form studio"
      className="min-w-0 space-y-4 rounded-xl border border-zinc-800 bg-zinc-950/20 p-3 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">Long-form studio</h2>
        {!!available.length && <select className={field + ' max-w-full sm:max-w-56'} aria-label="Saved scripts" value={active}
          disabled={lockedUI} onChange={e => open(e.target.value)}>
          <option value="">New script</option>
          {available.map(j => <option key={j.id} value={j.id}>{j.title}</option>)}
        </select>}
        {job && <Button variant="outline" size="sm" disabled={lockedUI} onClick={() => open('')}><Plus aria-hidden /> New script</Button>}
        <Button size="sm" variant="ghost" disabled={!!busy || !!pending} onClick={() => setRefresh(n => n+1)}>Refresh</Button>
      </div>
      {(busy || notice) && <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
        {busy || notice}
        {busy.startsWith('Generating') && <Button size="sm" variant="outline" onClick={() => {
          stop.current = true;
          setBusy('Pausing after this request…');
        }}><Pause aria-hidden /> Pause after this</Button>}
      </div>}
      {error && <p role="alert" className="break-words rounded-md border border-amber-600/50 p-2 text-sm">{error}</p>}
      {pending && !busy && <aside className="space-y-2 rounded-md border border-amber-600 p-3">
        <p>Unsaved audio is only in this tab. Download it before leaving.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => downloadBlob(pending.result.audioBlob, pending.result.metadata.filename)}>Download audio</Button>
          <Button size="sm" variant="outline" onClick={() => task('Saving…', () => commit(pending), pending.job.id)}>Retry local save</Button>
          <Button size="sm" variant="ghost" onClick={() => {
            if (confirm('Discard the unsaved copy in memory?')) setPending(null);
          }}>Discard copy</Button>
        </div>
      </aside>}
      {!ready ? null : !job || !segment ? (
        <fieldset disabled={lockedUI} className="min-w-0 space-y-3">
          <label className="grid gap-1 text-sm">Script title
            <input className={field} maxLength={128} placeholder="Optional" value={title} onChange={e => setTitle(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">Full text
            <Textarea dir="auto" id="chunk-editor" placeholder="Paste your script here" rows={8}
              className="min-h-44 max-h-96 resize-y bg-zinc-900 leading-relaxed"
              value={draft} onChange={e => writeDraft(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid min-w-36 flex-1 gap-1 text-xs">Split by
              <select className={field} value={mode} onChange={e => setMode(e.target.value as SplitMode)}>
                {splitModes.map(m => <option key={m} value={m}>{m[0].toUpperCase()+m.slice(1)}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs">Max characters
              <input type="number" min={1} max={limit} value={Math.min(length, limit) || ''} className={field + ' w-28'}
                onChange={e => setLength(Number(e.target.value))} />
            </label>
            <Button className={primary} onClick={split} disabled={!draft.trim() || draft.length > MAX_SOURCE}>Save &amp; split</Button>
          </div>
          <p className="text-xs text-zinc-400">{draft.length.toLocaleString()} / 100,000 · up to 500 segments. Save locally before leaving. No generation yet.</p>
          <p className="text-xs text-zinc-400">Smart groups sentences. Choose Sentences to replace one line at a time.</p>
        </fieldset>
      ) : (
        <fieldset disabled={lockedUI} className="min-w-0 space-y-4">
          <div className="space-y-2">
            <div className="flex flex-wrap justify-between gap-2 text-xs">
              <strong>{job.segments.filter(selectedTake).length} / {job.segments.filter(s => s.text.trim()).length} in mix</strong>
              <span>{job.segments.filter(s => selectedTake(s)?.approved).length} approved · saved in this browser</span>
            </div>
            <progress className="block h-1.5 w-full accent-purple-600" value={job.segments.filter(selectedTake).length}
              max={job.segments.filter(s => s.text.trim()).length || 1} aria-label="Narration progress" />
          </div>
          <div className="flex min-w-0 items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Previous segment" disabled={!index || dirty} onClick={() => setIndex(index-1)}><ChevronLeft /></Button>
            <select className={field + ' flex-1'} aria-label="Segment" value={index} disabled={dirty} onChange={e => setIndex(Number(e.target.value))}>
              {job.segments.map((s,i) => <option key={i} value={i}>
                {i+1}. {drafts[job.id + '/' + i] !== undefined ? 'Unsaved edit' : segmentState(s)} · {s.text.trim().slice(0,55)}
              </option>)}
            </select>
            <Button variant="outline" size="icon" aria-label="Next segment" disabled={index === job.segments.length-1 || dirty}
              onClick={() => setIndex(index+1)}><ChevronRight /></Button>
          </div>
          <div className="space-y-2">
            <label className="grid gap-1 text-sm">Segment {index+1} of {job.segments.length}
              <Textarea dir="auto" className="max-h-72 min-h-28 resize-y bg-zinc-900 leading-relaxed"
                value={draft} onChange={e => writeDraft(e.target.value)} />
            </label>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="mr-auto">{draft.length} characters · {segmentState(segment)}</span>
              {dirty && <>
                <Button variant="outline" size="sm" onClick={() => writeDraft()}>Discard edit</Button>
                <Button size="sm" disabled={draft.length > limit} onClick={() => change(editSegment(segment, draft))}>
                  {draft.trim() ? 'Save edit' : 'Skip segment'}
                </Button>
              </>}
              {!dirty && undo?.index === index && <Button size="sm" variant="outline" onClick={() => change(undo.before)}><Undo2 /> Undo</Button>}
            </div>
            {dirty && <p className="text-xs">Save to apply. Past takes stay available.{draft.length > limit && ' Limit ' + limit + '.'}</p>}
          </div>
          {attempt && <div className="space-y-2 rounded-md border border-amber-600/50 p-3 text-sm">
            <p>{attempt.message || 'Interrupted request. Check the provider before paying again.'}</p>
            <p className="text-xs">Batch generation skips this request. {attempt.requestId && 'ID ' + attempt.requestId}</p>
            {attempt.state !== 'rejected' && attempt.canStitch && <Button size="sm" variant="outline" onClick={recover} disabled={disabled || !!dirty}>Check provider history</Button>}
          </div>}
          {!!segment.takes.length && !dirty && !hidden && !busy.startsWith('Generating') &&
            <TakeEditor key={job.id + '-' + index + '-' + segment.takes.length} segment={segment} change={change}/>}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button id="longform-generate" className={primary} disabled={paidDisabled || !segment.text.trim()} onClick={() => generate(index)}>
                {attempt ? 'Retry segment' : selectedTake(segment) ? 'Generate another take' : 'Generate segment'}
              </Button>
              <Button variant="outline" onClick={() => generate('missing')} disabled={paidDisabled || !job.segments.some(s => s.text.trim() && !selectedTake(s) && !unresolved(s))}>
                Generate missing
              </Button>
            </div>
            <p className="break-words text-xs">{voiceName} · {settings.modelId} · {caps.stitching && settings.enableLogging !== false ? 'Fresh request IDs or text context' : caps.continuity ? 'Text context only' : 'Independent requests'}</p>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs">Input cap per run
                <input className={field + ' w-24'} type="number" min={1} value={cap || ''} onChange={e => setCap(Number(e.target.value))}/>
              </label>
              <label className="flex items-center gap-2 text-xs">Credit limit
                <input className={field + ' w-24'} type="number" min={1} placeholder="Optional" value={creditInput}
                  onChange={e => (onCreditLimitChange ?? setLocalLimit)(e.target.value)}/>
              </label>
              <Plan job={job} settings={settings} cap={cap}/>
            </div>
            {disabled && <p className="text-xs">Check the API connection or rate limit before generating.</p>}
            <Report job={job}/>
          </div>
          {unsavedEdit ? <p className="text-xs">Save or discard segment edits to generate and export.</p>
            : <ExportControls key={job.id} job={job} index={index} hidden={hidden}/>}
          <details className="text-xs">
            <summary className="cursor-pointer">Original text &amp; script options</summary>
            {job.baseline && <p className="mt-2 break-all">Initial settings · {job.baseline.voiceName} · {job.baseline.modelId} · seed {job.baseline.seed ?? 'automatic'}</p>}
            <p className="mt-2">Source offsets {segment.start}–{segment.end} · {job.mode}</p>
            <p dir="auto" className="my-2 max-h-40 overflow-auto whitespace-pre-wrap break-words">{job.source.slice(segment.start, segment.end)}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => writeDraft(job.source.slice(segment.start, segment.end))}>Restore text</Button>
              <Button variant="outline" size="sm" onClick={() => downloadBlob(new Blob([job.source]), job.title + '-source.txt')}>Original script</Button>
              <Button variant="outline" size="sm" onClick={() => downloadBlob(new Blob(job.segments.map(s => s.text)), job.title + '-edit.txt')}>Edited script</Button>
              <Button variant="ghost" size="sm" onClick={remove} disabled={unsavedEdit || job.segments.some(s => unresolved(s)?.state && unresolved(s)?.state !== 'rejected')}>Remove script</Button>
            </div>
          </details>
        </fieldset>
      )}
    </section>
  );
}
