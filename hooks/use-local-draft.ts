import {useCallback, useEffect, useRef, useState} from 'react'

type Draft = {key:string, value:string, enabled:boolean, apply:(value:string)=>void}

// Keep local edits visible if another tab writes during the debounce window.
// Never let an idle tab overwrite a newer draft just because it is closing.
export function useLocalDraft({key,value,enabled,apply}:Draft) {
  const prior=useRef<string|null>(null)
  const [conflict,setConflict]=useState(false)
  const [unavailable,setUnavailable]=useState(false)
  const [loaded,setLoaded]=useState(false)
  const locked=useRef(false)
  useEffect(()=>{
    try{prior.current=localStorage.getItem(key)}
    catch{setUnavailable(true)}
    setLoaded(true)
    const stop=()=>{locked.current=true}
    const changed=(e:StorageEvent)=>{
      if(e.key!==key)return
      try {
        const current=localStorage.getItem(key)
        if(current===prior.current)return
        setConflict(true)
      }catch{setUnavailable(true)}
    }
    window.addEventListener('storage',changed)
    window.addEventListener('workbench-profile-restored',stop)
    return ()=>{
      window.removeEventListener('storage',changed)
      window.removeEventListener('workbench-profile-restored',stop)
    }
  },[key])
  const persist=useCallback((force=false)=>{
    if(!enabled || !loaded || locked.current || (!force&&(prior.current===value || (prior.current===null && value==='')))) return
    try {
      const stored=localStorage.getItem(key)
      if(!force && stored!==prior.current && stored!==value) {setConflict(true);return}
      localStorage.setItem(key,value)
      prior.current=value
      setConflict(false)
      setUnavailable(false)
    } catch {setUnavailable(true)}
  },[enabled,loaded,key,value])
  useEffect(()=>{
    if(!enabled||!loaded)return
    const flush=()=>persist()
    const timer=setTimeout(flush,350)
    const hide=()=>{if(document.visibilityState==='hidden')flush()}
    window.addEventListener('pagehide',flush)
    window.addEventListener('beforeunload',flush)
    window.addEventListener('workbench-flush-drafts',flush)
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      clearTimeout(timer)
      window.removeEventListener('pagehide',flush)
      window.removeEventListener('beforeunload',flush)
      window.removeEventListener('workbench-flush-drafts',flush)
      document.removeEventListener('visibilitychange',hide)
    }
  },[enabled,loaded,persist])
  return {
    conflict,unavailable,
    keep:()=>persist(true),
    load:()=>{
      try{
        const next=localStorage.getItem(key)
        apply(next||'')
        prior.current=next
        setConflict(false)
      }catch{setUnavailable(true)}
    }
  }
}
