import { getGenerationAudioLocal, type ClientHistoryItem } from './client-db'
import { decoder, frameCount, WAV_LIMIT, WAV_RATE } from './longform-audio'

// Keep at most one decoded clip alive. Preserve stereo and duplicate mono into both channels.
export async function assemble(items:ClientHistoryItem[], pauseMs:number) {
  if(!items.length) throw Error('Add at least one clip.')
  const decode=decoder()
  const parts:Blob[]=[]
  let total=0
  for(const [index,item] of items.entries()){
    const blob=await getGenerationAudioLocal(item.id)
    if(!blob?.size)throw Error('Missing clip '+(index+1)+'. Nothing exported.')
    const decoded=await decode(blob)
    if(decoded.sampleRate!==WAV_RATE||decoded.numberOfChannels>2)throw Error('Expected mono or stereo audio.')
    const frames=frameCount(decoded)
    const pause=index+1===items.length?0:Math.round(Math.max(0,Math.min(pauseMs,5000))*WAV_RATE/1000)
    total+=4*(frames+pause)
    if(total+44>WAV_LIMIT)throw Error('Export fewer clips at once. Stereo WAV exports are limited to 96 MB.')
    const left=decoded.getChannelData(0),right=decoded.getChannelData(decoded.numberOfChannels-1)
    const pcm=new DataView(new ArrayBuffer(4*(frames+pause)))
    const sample=(v:number)=>Math.round(Math.max(-1,Math.min(1,v))*(v<0?32768:32767))
    for(let i=0;i<frames;i++){
      pcm.setInt16(i*4,sample(left[i]??0),true)
      pcm.setInt16(i*4+2,sample(right[i]??0),true)
    }
    parts.push(new Blob([pcm.buffer]))
  }
  const header=new DataView(new ArrayBuffer(44))
  const u32=(i:number,x:number)=>header.setUint32(i,x,true)
  const u16=(i:number,x:number)=>header.setUint16(i,x,true)
  const tag=(i:number,t:string)=>new Uint8Array(header.buffer).set(new TextEncoder().encode(t),i)
  tag(0,'RIFF')
  u32(4,total+36)
  tag(8,'WAVEfmt ')
  u32(16,16)
  u16(20,1)
  u16(22,2)
  u32(24,WAV_RATE)
  u32(28,WAV_RATE*4)
  u16(32,4)
  u16(34,16)
  tag(36,'data')
  u32(40,total)
  return new Blob([header.buffer,...parts],{type:'audio/wav'})
}
