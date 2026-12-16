// Preload only in a local test process. Never send provider traffic.
if (process.env.WORKBENCH_FIXTURE !== '1') throw Error('Fixture must be enabled explicitly.')
const originalFetch=globalThis.fetch
const {randomUUID}=require('node:crypto')
const {appendFileSync}=require('node:fs')
const clip=Buffer.alloc(44100*2+44)
clip.write('RIFF')
clip.writeUInt32LE(clip.length-8,4)
clip.write('WAVEfmt ',8)
clip.writeUInt32LE(16,16)
clip.writeUInt16LE(1,20)
clip.writeUInt16LE(1,22)
clip.writeUInt32LE(44100,24)
clip.writeUInt32LE(88200,28)
clip.writeUInt16LE(2,32)
clip.writeUInt16LE(16,34)
clip.write('data',36)
clip.writeUInt32LE(clip.length-44,40)
for(let i=0;i<44100;i++)clip.writeInt16LE(Math.round(1000*Math.sin(i/15)),44+i*2)
const voice={voice_id:'pNInz6obpgfrhhF21wbu',name:'Adam',labels:{},category:'premade'}
const models=['eleven_v4','eleven_v3','eleven_v4_turbo','eleven_multilingual_sts_v2'].map((model_id,i)=>({
  model_id, name:['Eleven v4','Eleven v3','Eleven v4 Turbo','Multilingual STS'][i],
  can_do_text_to_speech:i!==3,can_do_voice_conversion:i===3,
  maximum_text_length_per_request:i===1?5000:14000,
  languages:[{language_id:'en',name:'English'}]
}))
const history=[]
globalThis.fetch=async (input,init={})=>{
  const url=new URL(input instanceof Request?input.url:input)
  if(url.hostname!=='api.elevenlabs.io'){
    if(['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.protocol==='blob:')return originalFetch(input,init)
    throw Error('External call disabled in tests')
  }
  const route=url.pathname
  if(route==='/v1/models')return Response.json(models)
  if(route.endsWith('/voices'))return Response.json({voices:[voice],has_more:false,total_count:1})
  if(route.endsWith('/subscription'))return Response.json({tier:'creator',character_count:12,character_limit:20000})
  if(route==='/v1/history')return Response.json({history})
  if(route.startsWith('/v1/history/'))return new Response(clip,{headers:{'content-type':'audio/wav'}})
  if(!/^\/v1\/(text-to-speech|text-to-dialogue|voice-changer)/.test(route))return new Response('',{status:404})
  const body=typeof init.body==='string'?JSON.parse(init.body):Object.fromEntries(init.body)
  const text=body.text||body.inputs?.map(l=>l.text).join(' ')||'converted'
  const id=randomUUID()
  const headers={'request-id':id,'character-cost':String([...text].length)}
  if(process.env.WORKBENCH_LOG)appendFileSync(process.env.WORKBENCH_LOG,JSON.stringify({route,logging:url.searchParams.get('enable_logging'),model:body.model_id,seed:body.seed,settings:body.voice_settings,text,previous:body.previous_request_ids,language:body.language_code})+'\n')
  if(text==='rate limit')return new Response('',{status:429,headers:{'retry-after':'3'}})
  if(text==='invalid key')return new Response('',{status:401})
  if(url.searchParams.get("enable_logging")!=="false")history.unshift({history_item_id:id,request_id:id,source:'TTS',voice_id:voice.voice_id,model_id:body.model_id,text,date_unix:Math.floor(Date.now()/1000),content_type:'audio/wav',output_format:'wav_44100'})
  if(text==='uncertain'||text==='private take')return new Response('',{status:503,headers})
  if(text==='slow')await new Promise(r=>setTimeout(r,700))
  if(route.endsWith('/with-timestamps')){
    const characters=Array.from(text)
    return Response.json({audio_base64:clip.toString('base64'),alignment:{characters,
      character_start_times_seconds:characters.map((_,i)=>i/characters.length),
      character_end_times_seconds:characters.map((_,i)=>(i+1)/characters.length)}},{headers})
  }
  return new Response(clip,{headers:{...headers,'content-type':'audio/wav'}})
}
