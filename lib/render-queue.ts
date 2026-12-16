import type { CharacterAlignment } from '@/lib/models'
import { getHistoryMetadataLocal, hasStorageLocal, saveGenerationLocal, type ClientHistoryItem } from '@/lib/client-db'
import { recoverHistory } from '@/app/actions/recover-history'
import { nanoid } from 'nanoid'

export type RenderInput = Omit<ClientHistoryItem, 'createdAt' | 'filename' | 'requestId' | 'characterCost' | 'sizeBytes' | 'id' | 'processingTimeMs'>
type Audio = Pick<ClientHistoryItem, 'filename'|'requestId'|'characterCost'|'sizeBytes'|'processingTimeMs'> & {
  audioBase64: string
  alignment?: CharacterAlignment | null
  normalizedAlignment?: CharacterAlignment | null
}
type Result = {ok: true; value: Audio} | {ok:false; error:string; uncertain?:boolean; retryAfterMs?:number|null; requestId?:string|null; characterCost?:number|null}
export type Pending = {id:string; input: RenderInput; submittedAt:number; requestId?:string|null; characterCost?:number|null}
const prefix = 'workbench:pending:'
const signal = () => window.dispatchEvent(new Event('workbench-pending'))
export function forgetPending(id: string) {
  localStorage.removeItem(prefix + id)
  signal()
}
export function readPending(): Pending[] {
  try {
    return Object.keys(localStorage).filter(k=>k.startsWith(prefix)).flatMap(key=>{
      try {
        const p = JSON.parse(localStorage.getItem(key) || 'null')
        return p && key===prefix+p.id && typeof p.input?.text==='string' && Number.isFinite(p.submittedAt) ? [p] : []
      } catch { return [] }
    })
  } catch { return [] }
}
export function audioBlob(base64: string, name: string) {
  const data = atob(base64)
  if (!data) throw Error('Empty response. Check provider history before trying again.')
  const bytes = new Uint8Array(data.length)
  for(let i=0;i<bytes.length;i++) bytes[i]=data.charCodeAt(i)
  const type = name.endsWith('.wav') ? 'audio/wav' : name.endsWith('.opus') ? 'audio/ogg' : name.endsWith('.mp3') ? 'audio/mpeg' : 'application/octet-stream'
  return new Blob([bytes], {type})
}
export function downloadBlob(data: Blob, name:string) {
  const a=document.createElement('a')
  a.href=URL.createObjectURL(data)
  a.download=name.replace(/[/\\]/g,'_')
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href), 5000)
}

async function commit(p:Pending, audio:Audio) {
  const { audioBase64, ...details }=audio
  const blob=audioBlob(audioBase64, audio.filename)
  const item: ClientHistoryItem = {...p.input, ...details, id:p.id, sizeBytes:blob.size, createdAt:new Date().toISOString()}
  let saved=false
  try {
    await saveGenerationLocal(item,blob)
    saved=true
    forgetPending(p.id)
  } catch { /* The caller retains the Blob even if quota failed after a paid request. */ }
  return {item,blob,saved}
}

export async function recoverRender(p:Pending) {
  if((await getHistoryMetadataLocal()).some(item=>item.id===p.id)) {
    forgetPending(p.id)
    throw Error('Already in local history.')
  }
  if(p.input.zeroRetention)throw Error('Provider history disabled for this request.')
  const { text, voiceId, modelId }=p.input
  const res=await recoverHistory({text,voiceId,modelId,requestId:p.requestId,submittedAt:p.submittedAt})
  if(!res.ok) throw Error(res.error)
  const a=res.value
  return commit({...p,input:{...p.input,outputFormat:a.outputFormat || p.input.outputFormat}}, {
    filename:a.filename, audioBase64:a.audioBase64, sizeBytes:a.sizeBytes, requestId:a.requestId,
    processingTimeMs:0, characterCost:p.characterCost ?? null,
  })
}

export async function submitRender(input:RenderInput, submit:()=>Promise<Result>, onProblem?:(error:string,retryAfterMs?:number|null)=>void) {
  const run=async()=>{
    if(Number(localStorage.getItem('workbench:cooldown'))>Date.now()) throw Error('Wait for the rate limit to expire.')
    if(!navigator.onLine) throw Error('Offline. Nothing sent.')
    const list=readPending()
    if(list.length>=30) throw Error('Review pending requests before generating more audio.')
    const same=list.some(p=>p.input.text===input.text && p.input.modelId===input.modelId && p.input.voiceId===input.voiceId)
    if(same) throw Error('There is an unresolved request for this input. Check History before paying again.')
    const p:Pending={id:nanoid(),submittedAt:Date.now(),input}
    const record=()=>localStorage.setItem(prefix+p.id,JSON.stringify(p))
    try {
      await hasStorageLocal()
      record()
    } catch { throw Error('Browser storage unavailable. Nothing sent. Review storage or export a backup.') }
    try {
      let result: Result
      try { result=await submit() }
      catch { throw Error('Connection interrupted. Charges unknown. Check History before retrying.') }
      p.requestId=result.ok?result.value.requestId:result.requestId
      p.characterCost=result.ok?result.value.characterCost:result.characterCost
      try { record() } catch { /* Never discard received audio because the journal is full. */ }
      if(!result.ok) {
        if(result.uncertain===false) forgetPending(p.id)
        if(result.retryAfterMs || /\b429\b/.test(result.error)){
          try{
            const until=Date.now()+Math.max(1000,result.retryAfterMs||3000)
            localStorage.setItem('workbench:cooldown',String(Math.max(Number(localStorage.getItem('workbench:cooldown'))||0,until)))
          }catch{ /* The current tab can still report the rate limit. */ }
        }
        onProblem?.(result.error,result.retryAfterMs)
        throw Error(result.error + (result.uncertain===false ? '' : ' Charges unknown. Check History.'))
      }
      return await commit(p,result.value)
    } finally { signal() }
  }
  if(!navigator.locks) return run()
  return navigator.locks.request('workbench:paid-render',{ifAvailable:true},async lock=>{
    if(!lock) throw Error('A generation is already running in another tab.')
    return run()
  })
}
