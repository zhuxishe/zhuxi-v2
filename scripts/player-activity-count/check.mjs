import {chromium} from '@playwright/test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {readFileSync,writeFileSync} from 'node:fs'
const dest=new URL('../../output/player-activity-count-20261226/',import.meta.url)
const path=file=>fileURLToPath(new URL(file,dest))
const browser=await chromium.launch()
const ctx=await browser.newContext({viewport:{width:1100,height:1150},locale:'zh-CN',timezoneId:'Asia/Tokyo',reducedMotion:'reduce'})
const p=await ctx.newPage()
p.setDefaultTimeout(3500)
const errors=[]
p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
await ctx.route(/^https?:/,r=>{errors.push('External request');return r.abort()})
const samples=['before','after'].map(n=>JSON.parse(readFileSync(path(n+'.json'))))
const root=p.locator('#pair')
const frame=i=>p.frameLocator('iframe').nth(i)
const wait=async(selector,member=7)=>{
  for(const i of [0,1])await frame(i).locator('[data-member="'+member+'"] '+selector).first().waitFor()
  await p.waitForTimeout(250)
}
async function capture(file){
  await p.evaluate(()=>{
    for(const f of document.querySelectorAll('iframe')){
      const doc=f.contentDocument,el=doc.querySelector('[data-view]')
      const h=doc.querySelector('[role=dialog]')?530:Math.ceil(el.getBoundingClientRect().height)
      f.style.height=(h+2)+'px'
    }
  })
  await p.waitForTimeout(120)
  await root.screenshot({path:path(file+'.png'),animations:'disabled'})
}
async function choose(view,selector){
  await p.locator('button[value="'+view+'"]').click()
  if(selector==='[role=dialog]'){
    for(const i of [0,1])await frame(i).getByRole('dialog').waitFor()
  }else await wait(selector)
}
try{
  await p.goto(new URL('活动次数对比.html',dest).href)
  await wait('#home')
  for(const id of [7,1,4,2,3,10]){
    await p.selectOption('#who',String(id))
    await wait('#home',id)
    for(const i of [0,1]){
      const sample=samples[i][id],f=frame(i),count=sample.me.activity_count
      assert((await f.locator('#home').innerText()).includes('已参与 '+count+' 次活动'))
      for(const sel of ['#profile','#community'])assert((await f.locator(sel).innerText()).includes(count+' 次'))
      const expected=sample.me.compatibility_score?.toFixed(1)??(sample.me.compatibility_state==='locked'?'未开放':'累积中')
      for(const sel of ['#home','#profile','#community'])assert((await f.locator(sel+' button').first().innerText()).includes(expected))
      assert.equal(sample.me.compatibility_score,samples[0][id].me.compatibility_score)
      assert.equal(sample.me.compatibility_state,samples[0][id].me.compatibility_state)
    }
    if([7,1,4].includes(id))await capture(({7:'三个展示位置',1:'已公开分数',4:'尚未受评'})[id])
  }
  await p.selectOption('#who','7')
  await wait('#home')
  for(const lang of ['zh','ja']){
    await p.selectOption('#lang',lang)
    await choose('overview','#home')
    if(lang==='ja')await capture('日文主页')
    await choose('stats','#activity-stats')
    assert((await frame(1).locator('#activity-stats').innerText()).includes('秋季迎新派对'))
    assert(!(await frame(0).locator('#activity-stats').innerText()).includes('秋季迎新派对'))
    assert.equal(await frame(1).locator('#activity-stats > p').count(),0)
    await capture(lang==='zh'?'个人统计':'日文统计')
    await choose('rules','[role=dialog]')
    for(const i of [0,1])assert((await frame(i).getByRole('dialog').innerText()).includes('03:00'))
    assert.equal(await frame(1).getByRole('dialog').innerText(),await frame(0).getByRole('dialog').innerText())
    await capture(lang==='zh'?'合拍分说明':'日文合拍分说明')
  }
  await p.selectOption('#lang','zh')
  await choose('mini','.profile')
  assert(!(await frame(1).locator('.profile').innerText()).includes('只统计'))
  await capture('小程序资料')
  await choose('records','.activities-page')
  await frame(1).getByText('秋季迎新派对').waitFor()
  await capture('小程序活动记录')
  await choose('admin','#admin')
  await frame(1).locator('#peer-score-reviews details[open] > p').waitFor()
  await capture('后台说明')
  await choose('overview','#home')
  await p.uncheck('#mark')
  await p.waitForTimeout(180)
  assert.equal(await frame(1).locator('body.mark').count(),0)
  await p.check('#mark')
  for(const width of [320,375,390,768,1100]){
    await p.setViewportSize({width,height:900})
    await p.waitForTimeout(150)
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth&&Array.from(document.querySelectorAll('iframe')).every(f=>f.contentDocument.documentElement.scrollWidth<=f.contentWindow.innerWidth+1)), 'overflow at '+width)
  }
  assert.deepEqual(errors,[])
  writeFileSync(path('browser.json'),JSON.stringify({web:'PASS',samples:6,widths:[320,375,390,768,1100],languages:['zh','ja'],errors},null,2))
  console.log('PASS all scenarios, both languages, mini-program DOM previews and mobile widths')
}finally{await browser.close()}
