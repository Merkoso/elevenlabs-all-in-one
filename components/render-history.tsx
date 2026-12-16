'use client'

import { useState, useEffect } from 'react'
import { toast } from 'sonner'
import { getGenerationAudioLocal, getGenerationLocal, type ClientHistoryItem } from '@/lib/client-db'
import { downloadBlob, readPending, forgetPending, recoverRender, type Pending } from '@/lib/render-queue'
import { Button } from './ui/button'

export function PendingRequests({onSaved, busy}:{onSaved:()=>void; busy:boolean}) {
  const [list,setList]=useState<Pending[]>([])
  const [working,setWorking]=useState(false)
  useEffect(()=>{
    const update=()=>setList(readPending())
    update()
    window.addEventListener('storage', update)
    window.addEventListener('workbench-pending',update)
    return ()=>{window.removeEventListener('storage',update);window.removeEventListener('workbench-pending',update)}
  },[])
  if(!list.length) return null
  return <section className="rounded-lg border border-amber-700/50 p-4 text-sm space-y-3">
    <h3 className="font-semibold">Unconfirmed requests ({list.length})</h3>
    <p>These may have used credits. Check for an active render in another tab first. Recovery reads your latest 30 ElevenLabs history entries with your current key and downloads one match. When no request ID is available, a match by text, voice, model and time is approximate. It never submits a new generation.</p>
    {list.map(p=><div key={p.id} className="border-t py-2 flex flex-wrap items-center gap-2">
      <div className="flex-1 min-w-0 basis-52"><p className="truncate">{p.input.text.slice(0,120)}</p>
      <p className="text-xs break-all">{new Date(p.submittedAt).toLocaleString()} · {p.input.modelId} · {p.requestId || 'No request ID'}</p></div>
      {p.input.zeroRetention && <span>Provider history disabled for this request.</span>}
      {!p.input.zeroRetention && (p.input.type==='tts'||p.requestId) && <Button disabled={busy||working} size="sm" onClick={async()=>{
        setWorking(true)
        try {
          const result=await recoverRender(p)
          if(!result.saved) {downloadBlob(result.blob,result.item.filename); toast.warning('Local save failed. Check your download before leaving.')}
          else {onSaved();toast.success('Recovered to History. No new generation.')}
        } catch(e) {toast.error(e instanceof Error?e.message:'Recovery failed. No new generation.')}
        finally{setWorking(false)}
      }}>Check ElevenLabs history</Button>}
      <Button disabled={busy||working} size="sm" variant="outline" onClick={()=>{
        if(confirm('Remove this local reminder? Another generation may cost credits.')) forgetPending(p.id)
      }}>Dismiss</Button>
    </div>)}
  </section>
}

export async function downloadTake(item:ClientHistoryItem) {
  const blob=await getGenerationAudioLocal(item.id).catch(()=>null)
  if(blob?.size) downloadBlob(blob,item.filename)
  else toast.error('Audio missing from this browser. Check a backup.')
}

export function Timings({item}:{item:ClientHistoryItem}) {
  if(!item.hasAlignment && !item.alignment && !item.normalizedAlignment) return null
  return <Button variant="outline" size="sm" onClick={async()=>{
    const full=item.alignment||item.normalizedAlignment ? item : (await getGenerationLocal(item.id))?.metadata
    if(!full)return toast.error('Missing timing data.')
    downloadBlob(
    new Blob([JSON.stringify({alignment:full.alignment,normalized_alignment:full.normalizedAlignment})],{type:'application/json'}),
    item.id+'-timings.json'
   )}}>Timing JSON</Button>
}

export function LocalPlayer({item, onPlay}:{item:ClientHistoryItem; onPlay:(audio:HTMLAudioElement)=>void}) {
  const [url,setUrl]=useState('')
  const [loading,setLoading]=useState(false)
  const [requested,setRequested]=useState(false)
  useEffect(()=>{
    if(!requested)return
    let disposed=false, source=''
    setLoading(true)
    getGenerationAudioLocal(item.id).then(blob=>{
      if(disposed)return
      if(!blob?.size)throw Error()
      source=URL.createObjectURL(blob)
      setUrl(source)
    }).catch(()=>{if(!disposed){toast.error('Could not read local audio.');setRequested(false)}})
      .finally(()=>{if(!disposed)setLoading(false)})
    return ()=>{disposed=true;if(source)URL.revokeObjectURL(source)}
  },[requested,item.id])
  return <div className="flex gap-2 items-center flex-wrap w-full min-w-0">
    {url?<audio src={url} autoPlay controls className="h-9 min-w-0 flex-1" onPlay={e=>onPlay(e.currentTarget)} />:
      <Button size="sm" variant="outline" disabled={loading} onClick={()=>setRequested(true)}>Play take</Button>}
    <Timings item={item}/>
  </div>
}
