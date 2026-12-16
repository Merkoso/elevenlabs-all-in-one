'use client';

import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { getGenerationAudioLocal, getGenerationLocal } from '@/lib/client-db';
import { assembleWav, decoder, peaks } from '@/lib/longform-audio';
import { type LongformJob, type Segment, type Take, selectedTake, selectTake } from '@/lib/longform';
import { downloadBlob } from '@/lib/render-queue';
import { Button } from '@/components/ui/button';
import type { CharacterAlignment } from '@/lib/models';

const field = 'rounded-md border bg-zinc-900 p-2 min-w-0 text-sm';

type Clip = {
  source: Blob;
  name: string;
  voice: string;
  alignment?: CharacterAlignment | null;
  peaks?: number[];
  duration?: number;
};

function useObjectURL(blob?: Blob) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

function Waveform({ clip, take, onSilences }: {
  clip: Clip; take: Take; onSilences?: (value: NonNullable<Take['silences']>) => void
}) {
  const markers = take.silences ?? [];
  const [length, setLength] = useState('1000');
  const player = useRef<HTMLAudioElement>(null);
  const url = useObjectURL(clip.source);
  const [time, setTime] = useState(0);
  const duration = clip.duration ?? 0;
  const atMs = Math.round(time * 1000);
  const inside = (ms: number) => ms > take.trimStart && ms < duration * 1000 - take.trimEnd;
  const valid = inside(atMs) && Number.isInteger(+length) && +length > 0 && +length <= 60000 &&
    markers.length < 50 && !markers.some(m => m.atMs === atMs);
  const alignment = clip.alignment;
  const endTime = alignment?.character_end_times_seconds.at(-1);
  function seek(t: number) {
    if (player.current && Number.isFinite(t)) {
      player.current.currentTime = Math.max(0, Math.min(t, duration));
      setTime(t);
    }
  }
  return (
    <div className="space-y-2">
      {clip.peaks && duration > 0 && (
        <div className="relative overflow-hidden rounded-md bg-zinc-950">
          <svg className="h-16 w-full text-purple-500" viewBox="0 0 360 64" preserveAspectRatio="none" aria-hidden="true">
            {clip.peaks.map((v, i) => <line key={i} x1={2*i+1} x2={2*i+1} y1={31-30*v} y2={33+30*v} stroke="currentColor"/>)}
            <rect width={360*take.trimStart/1000/duration} height="64" opacity=".55" />
            <rect x={360*(1-take.trimEnd/1000/duration)} width="360" height="64" opacity=".55" />
            {markers.map(m => <rect key={m.atMs} x={360*m.atMs/1000/duration} width="2" height="64" fill="#5eead4"/>)}
            <rect x={360*time/duration} width="1.5" height="64" fill="currentColor"/>
          </svg>
          <input type="range" min={0} max={duration} step="0.01" value={time} aria-label="Seek in original take"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:opacity-70"
            onChange={e => seek(e.target.valueAsNumber)} />
        </div>
      )}
      <audio controls preload="metadata" ref={player} src={url} className="h-10 w-full min-w-0"
        onTimeUpdate={e => setTime(e.currentTarget.currentTime)} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="break-all">{clip.voice} · {take.modelId} · {take.cost ?? 'unknown'} cost</span>
        <Button size="sm" variant="outline" onClick={() => downloadBlob(clip.source, clip.name)}>
          <Download aria-hidden /> Original
        </Button>
      </div>
      {onSilences && duration > 0 && <details className="space-y-2 text-xs">
        <summary className="cursor-pointer">Insert silence · {markers.length} / 50</summary>
        <p>Pause the original and choose a quiet point on its waveform. Preview the edit below. No new generation.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1">Silence (ms)
            <input className={field + ' w-24'} type="number" min={1} max={60000} step={1} value={length}
              onChange={e => setLength(e.target.value)}/>
          </label>
          <Button size="sm" variant="outline" disabled={!valid} onClick={() => {
            player.current?.pause();
            onSilences([...markers, {atMs, durationMs: +length}].sort((a,b) => a.atMs - b.atMs));
          }}>Insert at {(atMs / 1000).toFixed(3)}s</Button>
        </div>
        {markers.map(m => <div key={m.atMs} className="flex flex-wrap items-center gap-2">
          <button className="underline" onClick={() => seek(m.atMs/1000)}>{m.atMs / 1000}s · +{m.durationMs} ms</button>
          {!inside(m.atMs) && <span>Outside trim · skipped</span>}
          <Button size="sm" variant="ghost" aria-label={'Remove pause at ' + m.atMs + ' ms'}
            onClick={() => onSilences(markers.filter(x => x.atMs !== m.atMs))}>Remove</Button>
        </div>)}
      </details>}
      {take.check === 'short' || (duration > 0 && endTime != null && endTime > duration + 0.25)
        ? <p role="alert" className="text-sm text-amber-600">Possible missing ending. Listen before approving.</p>
        : <p className="text-xs text-zinc-400">{take.check === 'aligned' ? 'Text matches timestamps. Verify by ear.' : 'No reliable alignment. Check the ending by ear.'}</p>}
      {alignment && duration > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer">Seek by timestamp</summary>
          <div className="mt-2 flex max-h-32 flex-wrap gap-1 overflow-y-auto">
            {alignment.characters.map((_, i) => {
              if (i % 20 || i >= 4000) return null;
              const start = alignment.character_start_times_seconds[i];
              return <button key={i} className="rounded border p-1.5 hover:bg-zinc-800" onClick={() => seek(start)}>
                {start.toFixed(1)}s · {alignment.characters.slice(i, i + 20).join('')}
              </button>;
            })}
          </div>
        </details>
      )}
    </div>
  );
}

type TakesProps = {
  segment: Segment;
  change: (next: Segment) => void;
};

export function TakeEditor({ segment, change }: TakesProps) {
  const { takes, selected, pauseMs } = segment;
  const [index, setIndex] = useState(takes.length - 1);
  const [clip, setClip] = useState<Clip>();
  const [error, setError] = useState('');
  const take = takes[index];
  useEffect(() => {
    let cancelled = false;
    setError('');
    setClip(undefined);
    void (async () => {
      const row = await getGenerationLocal(take.id);
      if (!row) throw Error('Take missing. Restore a backup before exporting.');
      if (cancelled) return;
      const loaded = {
        source: row.audioBlob, name: row.metadata.filename,
        voice: row.metadata.voiceName, alignment: row.metadata.alignment
      };
      setClip(loaded);
      const audio = await decoder()(row.audioBlob);
      if (!cancelled) setClip({ ...loaded, duration: audio.duration, peaks: peaks(audio) });
    })().catch(() => {
      if (!cancelled) setError('Cannot decode this take. Check the original file or restore a backup.');
    });
    return () => { cancelled = true; };
  }, [take.id]);

  function update(patch: Partial<Take>, pause = pauseMs) {
    change({ ...segment, pauseMs: pause, takes: takes.map((t, i) => i === index ? { ...t, ...patch } : t) });
  }
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">Listen
          <select className={field + ' flex-1'} value={index} onChange={e => setIndex(Number(e.target.value))}>
            {takes.map((t, i) => <option key={t.id} value={i}>
              Take {i+1}{selected === i ? ' · in mix' : ''}{t.approved ? ' · approved' : ''}
            </option>)}
          </select>
        </label>
        {takes.length > 1 && <Button variant="outline" size="sm"
          onClick={() => setIndex(index === (selected ?? 0) ? (index === takes.length - 1 ? 0 : takes.length - 1) : selected ?? 0)}>
          A/B
        </Button>}
        {selected !== index
          ? <Button size="sm" onClick={() => change(selectTake(segment, index))}>Use take</Button>
          : <Button size="sm" variant="outline" onClick={() => update({ approved: !take.approved })}>
            {take.approved ? 'Undo approval' : 'Approve'}
          </Button>}
      </div>
      {take.text !== segment.text && (
        <p dir="auto" className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-xs">
          <strong>Use take also restores its text. </strong>{take.text}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {clip && <Waveform key={take.id} clip={clip} take={take}
        onSilences={selected === index ? silences => update({silences, approved:false}) : undefined} />}
      {selected === index && (
        <details className="text-sm">
          <summary className="cursor-pointer">Trim &amp; pause</summary>
          <form key={take.id + '-' + take.trimStart + '-' + take.trimEnd + '-' + pauseMs}
            className="mt-3 flex flex-wrap items-end gap-2" onSubmit={e => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const trimStart = Number(data.get('start'));
              const trimEnd = Number(data.get('end'));
              if ((trimStart + trimEnd) && (!clip?.duration || trimStart + trimEnd >= 1000 * clip.duration)) {
                setError('Trim must leave some audio.');
                return;
              }
              setError('');
              update({ trimStart, trimEnd, approved: false }, Number(data.get('pause')));
            }}>
            {([
              ['start', 'Trim start', take.trimStart], ['end', 'Trim end', take.trimEnd],
              ['pause', 'Pause after', pauseMs]
            ] as const).map(([name,label,value]) => <label key={name} className="grid gap-1 text-xs">{label} (ms)
              <input className={field + ' w-28'} name={name} type="number" step={1} min={0} required
                max={name === 'pause' ? 10000 : 600000} defaultValue={value}/>
            </label>)}
            <Button size="sm" variant="outline">Apply timing</Button>
            <p className="w-full text-xs text-zinc-400">Changes affect previews and WAV only. No added pause after the final clip of the script.</p>
          </form>
        </details>
      )}
    </div>
  );
}

type ExportProps = { job: LongformJob; index: number; hidden: boolean };

export function ExportControls({ job, index, hidden }: ExportProps) {
  const [range, setRange] = useState([1, job.segments.length]);
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState<Blob>();
  const [singlePreview,setSinglePreview] = useState(false);
  const [error, setError] = useState('');
  const stop = useRef(false);
  const url = useObjectURL(preview);
  const segments = job.segments;
  const next = segments.findIndex((s, i) => i > index && !!s.text.trim());
  const previous = segments.findLastIndex((s, i) => i < index && !!s.text.trim());
  const neighbors = [previous, next].filter(n => n >= 0);
  const valid = range.every(Number.isInteger) && range[0] >= 1 && range[1] <= segments.length && range[0] <= range[1];
  const selection = valid ? segments.slice(range[0] - 1, range[1]).filter(s => s.text.trim()) : [];
  const ready = selection.length > 0 && selection.every(selectedTake);
  useEffect(() => {
    setPreview(undefined);
    setError('');
    return () => { stop.current = true; };
  }, [index, job.revision, hidden]);
  async function render(adjacent = -1, single = false) {
    const join = adjacent >= 0;
    const clips = join ? (adjacent < index ? [segments[adjacent], segments[index]] : [segments[index], segments[adjacent]]) : single ? [segments[index]] : selection;
    if (!join && !single && clips.some(s => !selectedTake(s)?.approved) &&
        !confirm('Some takes have not been approved by ear. Export them anyway?')) return;
    setError('');
    setPreview(undefined);
    setSinglePreview(single);
    setBusy('Preparing…');
    stop.current = false;
    try {
      const decode = decoder();
      const wav = await assembleWav(clips, {
        preview: join,
        includeTrailingPause: !join && !single && segments.slice(range[1]).some(s => !!s.text.trim()),
        decode: async id => {
          const blob = await getGenerationAudioLocal(id);
          if (!blob) throw Error('Recording missing. Restore a backup.');
          return decode(blob);
        },
        stopped: () => stop.current,
        progress: (n, total) => setBusy('Rendering ' + n + ' / ' + total)
      });
      if (stop.current) return;
      if (join || single) setPreview(wav);
      else downloadBlob(wav, job.title + '-' + range.join('-') + '.wav');
    } catch (e) {
      if (!stop.current) setError(e instanceof Error ? e.message : 'Local render failed.');
    } finally { setBusy(''); }
  }

  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center gap-2">
        {selectedTake(segments[index]) && <Button size="sm" variant="outline" disabled={!!busy}
          onClick={() => render(-1,true)}>Preview edited take</Button>}
        {neighbors.map(adjacent =>
          <Button key={adjacent} size="sm" variant="outline"
            disabled={!!busy || !selectedTake(segments[index]) || !selectedTake(segments[adjacent])}
            onClick={() => render(adjacent)}>Preview join · {Math.min(index, adjacent)+1}–{Math.max(index, adjacent)+1}</Button>)}
        <Button size="sm" variant="outline" onClick={() => render()} disabled={!!busy || !ready}>
          <Download aria-hidden /> Export WAV
        </Button>
        {busy && <Button variant="ghost" size="sm" onClick={() => { stop.current = true; }}>Cancel · {busy}</Button>}
      </div>
      {url && <audio src={url} controls autoPlay className="h-10 w-full min-w-0" aria-label={singlePreview?'Edited take preview':'Join preview'}/>}
      <details className="text-xs text-zinc-400">
        <summary className="cursor-pointer">Export range · {range.join('–')} · 44.1 kHz mono · 96 MiB max</summary>
        <div className="mt-2 flex flex-wrap gap-3">
          {['From segment','Through segment'].map((name, i) => <label key={name} className="grid gap-1">{name}
            <input type="number" className={field + ' w-24'} min={1} max={segments.length} value={range[i] || ''}
              onChange={e => setRange(range.map((n,k) => i === k ? Number(e.target.value) : n))} />
          </label>)}
        </div>
        {!ready && <p>Choose a range with a take for each non-empty segment.</p>}
      </details>
      {error && <p role="alert" className="text-sm text-amber-600">{error}</p>}
    </div>
  );
}
