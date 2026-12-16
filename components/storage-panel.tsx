'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { HardDrive } from 'lucide-react';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';
import {
  deleteGenerationsLocal, deleteProfileLocal, protectedGeneration, getStorageInventoryLocal, subscribeToStorageChanges
} from '@/lib/client-db';
import { applyProfile } from '@/lib/portable-profile';
import { commitImport, exportBackup, planImport, type ImportPlan } from '@/lib/portable';

function size(value: number) {
  if (value < 1024) return value + ' B';
  if (value < 1024 ** 2) return (value / 1024).toFixed(1) + ' KiB';
  if (value < 1024 ** 3) return (value / 1024 ** 2).toFixed(1) + ' MiB';
  return (value / 1024 ** 3).toFixed(1) + ' GiB';
}

function message(error: unknown) {
  if (error instanceof Error) {
    switch (error.name) {
      case 'QuotaExceededError': return 'Browser storage is full. Back up your work and free space before retrying.';
      case 'SecurityError': return 'Browser storage is blocked for this site.';
      case 'ConstraintError': return 'An ID is already in use. No changes were saved.';
      case 'SyntaxError': case 'RangeError': case 'ZodError': return 'Invalid or unsupported backup data. No changes were saved.';
      default: return error.message;
    }
  }
  return 'Could not access local storage.';
}

async function inventory() {
  const { generations, projects, linked, profiles } = await getStorageInventoryLocal();
  const clips = generations.map(metadata => ({
    id: metadata.id, title: metadata.text.slice(0, 80) || metadata.filename, bytes: metadata.sizeBytes,
    createdAt: metadata.createdAt, protected: protectedGeneration(metadata, linked)
  })).sort((a, b) => b.bytes - a.bytes);
  return { clips, projects, profiles };
}

type Props = {
  activeProjectId: string | null;
  onChanged?: () => void;
  busy?: boolean;
  unsavedDraft?: boolean;
};

export function StoragePanel({ activeProjectId, onChanged, busy = false, unsavedDraft = false }: Props) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof inventory>>>();
  const [estimate, setEstimate] = useState<StorageEstimate>();
  const [project, setProject] = useState('');
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [limit, setLimit] = useState(20);
  const [preview, setPreview] = useState<ImportPlan>();
  const fileInput = useRef<HTMLInputElement>(null);
  const { usage, quota } = estimate ?? {};
  const free = quota != null && usage != null ? Math.max(0, quota - usage) : null;
  const low = free !== null && quota !== undefined && (free < 50 * 1024 ** 2 || free < quota * 0.1);

  const refresh = useCallback(async () => {
    try {
      setData(await inventory());
      setChecked([]);
      setLimit(20);
    } catch (e) { setError(message(e)); }
  }, []);

  useEffect(() => {
    const changed = () => {
      onChanged?.();
      if (open) {
        setPreview(undefined);
        void refresh();
      }
    };
    return subscribeToStorageChanges(changed);
  }, [open, refresh, onChanged]);

  useEffect(() => {
    const update = () => navigator.storage?.estimate?.().then(setEstimate).catch(() => setEstimate(undefined));
    update();
    window.addEventListener('workbench-storage-write', update);
    return () => window.removeEventListener('workbench-storage-write', update);
  }, [open]);

  async function run(label: string, operation: () => Promise<void>) {
    setWorking(label);
    setError('');
    setStatus('');
    try {
      await operation();
    } catch (e) { setError(message(e)); }
    finally { setWorking(''); }
  }

  function download(projectId: string | null) {
    void run('Preparing ZIP…', async () => {
      const result = await exportBackup(projectId);
      const link = document.createElement('a');
      link.download = result.filename;
      link.href = URL.createObjectURL(result.blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      setStatus('Download requested. Check the ZIP before clearing data.' +
        (result.placeholders ? ' ' + result.placeholders + ' legacy batches have metadata only.' : '') +
        (result.skippedSettings ? ' Some editor settings could not be read and were omitted.' : ''));
    });
  }

  const clips = data?.clips ?? [];
  const eligible = clips.filter(clip => !clip.protected);
  const selected = eligible.filter(clip => checked.includes(clip.id));
  const selectedSize = size(selected.reduce((total, clip) => total + clip.bytes, 0));
  const adding = preview?.data;
  const changes = adding && Object.values(adding).some(items => items.length);
  const disabled = !!working || busy;

  return <Dialog open={open} onOpenChange={next => {
    if (working) return;
    setOpen(next);
    setPreview(undefined);
    setError('');
    setStatus('');
    setData(undefined);
    setProject(activeProjectId ?? '');
    if (next) void refresh();
  }}>
    <DialogTrigger asChild>
      <Button variant="outline" size="sm" className="shrink-0 gap-2 text-xs">
        <HardDrive className="size-4" /> Storage &amp; backup
        {low && <span className="text-amber-500">Low space</span>}
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl text-sm">
      <DialogHeader>
        <DialogTitle>Storage &amp; backup</DialogTitle>
        <DialogDescription>Saved in this browser on this site. Clearing site data or browser eviction can remove your work.</DialogDescription>
      </DialogHeader>
      <div className="space-y-1">
        {data && <p className="font-medium">{clips.length} recordings · {size(clips.reduce((n, c) => n + c.bytes, 0))} of local audio</p>}
        <p className="text-muted-foreground text-xs">{quota && usage != null
          ? 'Site estimate · ' + size(usage) + ' used of ' + size(quota) : 'Browser storage estimate unavailable.'}</p>
        {low && <p role="alert" className="text-amber-500">Low storage. Export a backup before generating more audio.</p>}
        {unsavedDraft && <p role="alert" className="text-amber-500">Only saved drafts can be exported. Resolve the draft warning before applying a profile.</p>}
        {busy && <p>Wait for the current rendering session to finish before changing saved data.</p>}
        {working && <p role="status">{working}</p>}
        {status && <p role="status" className="font-medium">{status}</p>}
        {error && <p role="alert" className="text-red-500 break-words">{error}</p>}
      </div>

      <section className="space-y-3 border-t pt-3">
        <h3 className="font-semibold">Transfer saved work</h3>
        <p className="text-muted-foreground text-xs">Unencrypted ZIP with scripts, recordings, jobs and voice references. A full export includes editor drafts and settings. API keys and single-render reminders stay here.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={disabled || !data} onClick={() => download(null)}>Export workspace</Button>
          <Button size="sm" variant="outline" disabled={disabled || !data} onClick={() => fileInput.current?.click()}>Import backup</Button>
          <input ref={fileInput} hidden aria-label="Backup file" type="file" accept=".zip,.json" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            setPreview(undefined);
            if (file) void run('Checking archive…', async () => setPreview(await planImport(file)));
          }}/>
        </div>
        {!!data?.projects.length && <div className="flex items-center flex-wrap gap-2">
          <select aria-label="Project to export" value={project} onChange={e => setProject(e.target.value)}
            className="bg-background text-foreground min-w-0 flex-1 border rounded-md px-2 py-1 text-sm">
            <option value="">Choose project</option>
            {data.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <Button variant="outline" size="sm" disabled={disabled || !project} onClick={() => download(project)}>Export project</Button>
        </div>}
        {preview && adding && <div className="space-y-2 bg-muted/50 border rounded-lg p-3" aria-live="polite">
          <h4 className="font-semibold">{changes ? 'Ready to add' : 'Everything is already here.'}</h4>
          <p>{adding.projects.length} projects · {adding.jobs.length} jobs · {adding.generations.length} recordings ({size(preview.audioBytes)}) · {adding.customVoices.length} voices · {adding.profiles.length} profiles</p>
          {!!adding.projects.length && <p className="break-words">{adding.projects.slice(0, 5).map(p => p.name).join(', ')}</p>}
          <p>Matching records are skipped. Existing data stays untouched.</p>
          {!!preview.keptVoices && <p>Keeping local names and labels for {preview.keptVoices} shared voice IDs.</p>}
          {!!preview.remapped && <p>Conflicting IDs will become separate copies with new links.</p>}
          {!!preview.placeholders && <p>{preview.placeholders} legacy batches have metadata only.</p>}
          {!!adding.profiles.length && <p>Apply imported settings and tags separately below.</p>}
          {free !== null && preview.audioBytes > free && <p role="alert">This exceeds estimated free space.</p>}
          <div className="flex gap-2">
            {changes && <Button size="sm" disabled={disabled} onClick={() => run('Merging…', async () => {
              await commitImport(preview);
              setPreview(undefined);
              setStatus('Backup merged. No existing records were replaced.');
              await refresh();
              onChanged?.();
            })}>Merge backup</Button>}
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => setPreview(undefined)}>Cancel</Button>
          </div>
        </div>}
      </section>
      {!!data?.profiles.length && <section className="space-y-2 border-t pt-3">
        <h3 className="font-semibold">Settings profiles</h3>
        <p className="text-muted-foreground text-xs">Applying saves your current profile, merges tags, replaces included drafts and preferences, and reloads this tab. Close other Workbench tabs first.</p>
        {data.profiles.map(profile => <div key={profile.id} className="flex gap-2 items-center flex-wrap">
          <div className="flex-1 min-w-0">
            <p className="text-xs">{new Date(profile.createdAt).toLocaleString()} · {Object.keys(profile.settings).length} settings</p>
            <p className="truncate">{profile.settings['tts-workbench-text'] || profile.settings['tts-workbench-chunk-text'] || 'Tags and preferences'}</p>
          </div>
          <Button size="sm" variant="outline" disabled={disabled || unsavedDraft} onClick={() => {
            if (confirm('Apply this profile and reload? Close other Workbench tabs and finish any active work first.')) {
              void run('Applying…', () => applyProfile(profile));
            }
          }}>Apply profile</Button>
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => {
            if (confirm('Delete this saved settings profile? This cannot be undone.')) {
              void run('Deleting…', async () => { await deleteProfileLocal(profile.id); await refresh(); });
            }
          }}>Remove</Button>
        </div>)}
      </section>}
      {data && <section className="space-y-2 border-t pt-3">
        <h3 className="font-semibold">Free up space</h3>
        <p className="text-xs text-muted-foreground">{clips.length - eligible.length} protected by stars, best takes, projects or jobs. Nothing is deleted automatically.</p>
        {!!eligible.length && <>
          <div className="max-h-44 overflow-y-auto">
            {eligible.slice(0, limit).map(clip => <label key={clip.id} className="flex items-center gap-2 py-2 cursor-pointer text-xs">
              <input type="checkbox" checked={checked.includes(clip.id)} disabled={disabled}
                onChange={e => setChecked(e.target.checked ? [...checked, clip.id] : checked.filter(id => id !== clip.id))}/>
              <span className="min-w-0 flex-1 truncate">{clip.title}<br/>{new Date(clip.createdAt).toLocaleString()}</span>
              <span>{size(clip.bytes)}</span>
            </label>)}
            {limit < eligible.length && <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 20)}>Show more</Button>}
          </div>
          <Button size="sm" variant="destructive" disabled={disabled || !selected.length} onClick={() => {
            if (confirm('Permanently delete ' + selected.length + ' recordings (' + selectedSize + ')? This cannot be undone.')) {
              void run('Deleting…', async () => {
                await deleteGenerationsLocal(selected.map(clip => clip.id));
                await refresh();
                onChanged?.();
                setStatus('Selected recordings deleted.');
              });
            }
          }}>Delete selected ({selectedSize})</Button>
        </>}
      </section>}
    </DialogContent>
  </Dialog>;
}
