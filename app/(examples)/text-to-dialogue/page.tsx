'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { AudioPlayer } from '@/app/(examples)/text-to-dialogue/components/audio-player';
import { TextToDialoguePromptBar } from '@/components/prompt-bar/text-to-dialogue';
import type { ClientHistoryItem } from '@/lib/client-db';

type DialogueItem = { item: ClientHistoryItem; url: string; saved: boolean };

export default function TextToDialoguePage() {
  const [dialogues, setDialogues] = useState<DialogueItem[]>([]);
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const current = urls.current;
    return () => { current.forEach(url => URL.revokeObjectURL(url)); current.clear(); };
  }, []);

  return (
    <div className="h-full overflow-y-auto">
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
        <h1 className="text-3xl font-semibold">Text to Dialogue</h1>
        <p className="text-sm text-zinc-300">
          Each generation sends your lines and voice IDs through this host to ElevenLabs using your key.
          Saved takes stay in this browser. Review them in <Link href="/text-to-speech" className="underline">Workbench history</Link>.
        </p>
        <div aria-live="polite" className="max-h-[45vh] space-y-3 overflow-y-auto">
          {dialogues.map(({ item, url, saved }) => (
            <section key={item.id} className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4">
              <h2 className="font-medium">{item.modelId} · {new Date(item.createdAt).toLocaleTimeString()}</h2>
              {!saved && <p role="alert" className="text-amber-200">Could not save this take. Download it before leaving.</p>}
              <AudioPlayer src={url} />
              <p className="break-all text-xs text-zinc-300">
                {item.characterCost == null ? 'Cost unavailable' : `Reported character cost ${item.characterCost}`}
                {' · '}{item.requestId ? 'Request ' + item.requestId : 'No request ID returned'}
              </p>
              <a href={url} download={item.filename} className="text-sm underline">Download MP3</a>
            </section>
          ))}
        </div>
        <TextToDialoguePromptBar onGenerateStart={() => undefined} onGenerateComplete={(_, url, item, saved) => {
          urls.current.add(url);
          setDialogues(old => [{ url, item, saved }, ...old]);
        }} />
      </main>
    </div>
  );
}
