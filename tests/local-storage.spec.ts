import {test, expect, type Page} from '@playwright/test'

async function open(page: Page) {
  await page.goto('/text-to-speech')
  await expect(page.locator('[data-ready=true]')).toBeVisible()
}
const editor=(page:Page)=>page.getByLabel('Source script',{exact:true})
const draftKey='tts-workbench-text'
test('a long script, a cleared script and empty-seed lock survive reload',async({page})=>{
  await open(page)
  const long='Hello. 世界! '.repeat(1100)+'Tail'
  await editor(page).fill(long)
  await page.reload()
  await expect(editor(page)).toHaveValue(long)
  await editor(page).fill('')
  await page.getByText('Advanced · Seed, language & output').click()
  await page.getByRole('button',{name:'Lock seed',exact:true}).click()
  await expect(page.locator('#seed-input')).toHaveValue(/^\d+$/)
  const seed=await page.locator('#seed-input').inputValue()
  await page.reload()
  await expect(editor(page)).toHaveValue('')
  await expect(page.locator('#seed-input')).toHaveValue(seed)
  await expect.poll(()=>page.evaluate(k=>localStorage.getItem(k),draftKey)).toBe('')
})
test('concurrent draft changes require a decision, including blank text',async({page,context})=>{
  await open(page)
  const other=await context.newPage()
  await open(other)
  await editor(page).fill('first script')
  await other.getByRole('alert').filter({hasText:'Script ·'}).getByRole('button',{name:'Load other draft'}).click()
  await expect(editor(other)).toHaveValue('first script')
  await editor(other).fill('')
  await expect(page.getByText(/This draft changed/).first()).toBeVisible()
  await expect(editor(page)).toHaveValue('first script')
  await expect.poll(()=>page.evaluate(k=>localStorage.getItem(k),draftKey)).toBe('')
  await page.getByRole('alert').filter({hasText:'Script ·'}).getByRole('button',{name:'Keep this tab'}).click()
  await expect.poll(()=>page.evaluate(k=>localStorage.getItem(k),draftKey)).toBe('first script')
})
test('older profiles keep v3 and appearance, malformed controls do not block access',async({page})=>{
  await page.addInitScript(()=>{
    for(const [key,value] of Object.entries({'tts-model-id':'eleven_v3','snippets':'[','favorites':'{}','dialogue-lines':'invalid','zoom-level':'100','takes-count':'500','theme-color':'purple','theme-mode':'light','text':'existing','stability':'NaN','seed':'999 888'}))
      localStorage.setItem('tts-workbench-'+key,value)
  })
  await open(page)
  await expect(editor(page)).toHaveValue('existing')
  await expect(page.locator('#model-select')).toHaveText(/Eleven v3/)
  await expect(page.getByText(/Seed must be an integer/)).toBeVisible()
  await expect(page.locator('html')).toHaveClass(/theme-purple/)
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  expect(await page.evaluate(()=>localStorage.getItem('tts-workbench-takes-count'))).toBe('10')
  await expect(page.getByRole('slider',{name:'Stability'})).toHaveAttribute('aria-valuenow','0.5')
})
test('quota denial leaves a copyable script and visible warning',async({page})=>{
  await page.addInitScript(()=>{
    const write=Storage.prototype.setItem
    Storage.prototype.setItem=function(key,value){
      if(key==='tts-workbench-text')throw new DOMException('Full','QuotaExceededError')
      return write.call(this,key,value)
    }
  })
  await open(page)
  await editor(page).fill('unsaved draft')
  await expect(page.getByText(/Could not save your draft/).first()).toBeVisible()
  await expect(editor(page)).toHaveValue('unsaved draft')
})
test('no generation from a keyboard shortcut without a key',async({page})=>{
  await open(page)
  let count=0
  page.on('request',req=>{if(req.method()==='POST')count++})
  await editor(page).fill('local')
  await editor(page).press('Control+Enter')
  await expect(page.locator('#expressive-generate-btn')).toBeDisabled()
  await page.getByText('Send to Long form').click()
  await expect(page.locator('#chunk-editor')).toHaveValue('local')
  expect(count).toBe(0)
})
for(const width of [360,1280]){
  test('workspace modes fit at '+width+'px and routes render',async({page})=>{
    const issues:string[]=[]
    page.on('pageerror',e=>issues.push(e.message))
    await page.setViewportSize({width,height:820})
    await open(page)
    expect((await editor(page).boundingBox())!.y).toBeLessThan(800)
    for(const label of ['Long form','Dialogue','Voice changer','Assembly','History','Expressive TTS']){
      await page.getByRole('navigation',{name:'Studio modes'}).getByRole('button',{name:label}).click()
      const offScreen=await page.locator('main [data-ready=true] button:visible, [data-ready=true] textarea:visible').evaluateAll(nodes=>nodes.filter(n=>{
        const rect=n.getBoundingClientRect()
        return rect.right>innerWidth+2||rect.left<0
      }).map(n=>n.getAttribute('title')||n.textContent?.trim().slice(0,40)))
      expect.soft(offScreen,label).toEqual([])
    }
    for(const route of ['/music','/text-to-dialogue','/sound-effects','/speech-to-text','/conversational-ai']){
      expect((await page.goto(route))?.status(),route).toBe(200)
      await expect(page.locator('body')).not.toContainText('Application error')
    }
    expect(issues).toEqual([])
  })
}
