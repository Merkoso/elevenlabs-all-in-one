import { randomBytes } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const scratch=mkdtempSync(join(tmpdir(),'workbench-test-'))
const env={...process.env, IRON_SESSION_SECRET_KEY:randomBytes(48).toString('hex'), ELEVENLABS_API_KEY:'',
  NEXT_TELEMETRY_DISABLED:'1', WORKBENCH_FIXTURE:'1', WORKBENCH_LOG:join(scratch,'events.jsonl')}
const next='node_modules/next/dist/bin/next'
const run=(...command)=>{
  const result=spawnSync(process.execPath,command,{env,stdio:'inherit'})
  if(result.status!==0)throw Error('Failed '+command[0])
}
async function test(){
  if(!process.argv.includes('--built')){
    run('node_modules/eslint/bin/eslint.js','app','lib','components','tests','hooks')
    run('--test',...readdirSync('tests').filter(f=>f.endsWith('.test.cjs')).map(f=>join('tests',f)))
    run(next,'build')
  }
  const port=await new Promise((resolve,reject)=>{
    const srv=createServer()
    srv.on('error',reject)
    srv.listen(0,'127.0.0.1',()=>{const p=srv.address().port;srv.close(()=>resolve(p))})
  })
  env.TEST_BASE_URL='http://127.0.0.1:'+port
  const server=spawn(process.execPath,['--require','./tests/provider-fixture.cjs',next,'start','-H','127.0.0.1','-p',String(port)],{env,stdio:'inherit'})
  try{
    let ready=false
    for(let i=0;i<60&&!ready;i++){
      await sleep(250)
      ready=await fetch(env.TEST_BASE_URL+'/api/session').then(r=>r.ok,()=>false)
    }
    if(!ready)throw Error('Test server did not start.')
    run('node_modules/@playwright/test/cli.js','test','--project=chromium',...process.argv.slice(2).filter(a=>a!=='--built'))
  }finally{server.kill()}
}
try{await test()}finally{rmSync(scratch,{recursive:true,force:true})}
