import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { writeFileSync,readFileSync } from 'node:fs'
const dest=new URL('../../output/admin-participation-20261226/',import.meta.url)
const path=file=>fileURLToPath(new URL(file,dest))
const db=JSON.parse(readFileSync(path('new.json'),'utf8'))
const browser=await chromium.launch()
const errors=[]
const context=await browser.newContext({timezoneId:'Asia/Tokyo',locale:'zh-CN',reducedMotion:'reduce',viewport:{width:1440,height:940}})
await context.route(/^https?:/,route=>{errors.push('external request');return route.abort()})
const capture=async (p,name)=>p.screenshot({path:path(name+'.png'),animations:'disabled'})
const list='ul[aria-label="合拍分数成员名单"]'
const sortbar='[aria-label="按列排序和筛选"]'
async function open(file){
  const p=await context.newPage()
  p.setDefaultTimeout(3200)
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  await p.goto(new URL(file,dest).href)
  await p.locator(list).waitFor()
  await p.evaluate(()=>document.fonts.ready)
  return p
}
const widths=[320,360,390,768,1024,1100,1280,1440]
const size=async(p,w)=>{
  await p.setViewportSize({width:w,height:w>=1024?940:900})
  await p.waitForTimeout(250) // sidebar width transition at the mobile breakpoint
}
async function layout(p,w){
  const issues=await p.evaluate(()=>{
    const problems=[]
    for (const e of document.querySelectorAll('main,body,main form,main li,main li>a,[aria-label="按列排序和筛选"]')) {
      if(e.scrollWidth>e.clientWidth+2)problems.push([e.tagName,e.scrollWidth,e.clientWidth])
    }
    const group=document.querySelector('[aria-label="按列排序和筛选"]')
    const headers=[...group.querySelectorAll('button')]
    const box=group.getBoundingClientRect()
    const rects=headers.map(e=>e.getBoundingClientRect())
    rects.forEach((r,i)=>{
      if(r.right>box.right||r.left<box.left)problems.push(['outside',i])
      if(i&&r.top===rects[i-1].top&&r.left<rects[i-1].right-1)problems.push(['overlap',i])
    })
    return problems
  })
  console.log('layout',w,JSON.stringify(issues))
  return issues
}
const col=(p,name)=>p.locator(sortbar).getByRole('button',{name:new RegExp('^'+name)})
async function order(p,key,dir){
  const title=key==='activity_count'?'受评活动数':'活动参与数'
  await col(p,title).click()
  const label=dir==='asc'?'从少到多':'从多到少'
  await p.getByLabel(title+'选项').getByRole('link',{name:label,exact:true}).click()
  await p.getByLabel(title+'选项').waitFor({state:'hidden'})
  await p.getByText(title+' · '+label,{exact:true}).waitFor()
  const names=await p.locator(list+' li>a>div:first-child>p:first-child').allTextContents()
  assert.deepEqual(names,db.orders[key+'-'+dir].map(id=>db.details[id].member.full_name))
}
try {
 const old=await open('修改前.html'),p=await open('后台预览.html')
 const problems=[]
 for(const w of widths){
   await size(p,w)
   problems.push(...(await layout(p,w)).map(issue=>[w,issue]))
   if([390,1024,1440].includes(w)){
     await size(old,w)
     await capture(old,'before-'+w)
     await capture(p,'after-'+w)
   }
 }
 for(const w of [1440,390]){
   await size(p,w)
   for(const key of ['activity_count','participation_count']){
     for(const dir of ['asc','desc'])await order(p,key,dir)
   }
   await p.mouse.move(0,0)
   await p.evaluate(()=>{window.scrollTo(0,0); document.querySelector('main').scrollTop=0})
   await p.waitForTimeout(300)
   await capture(p,'sort-'+w)
   await col(p,'活动参与数').click()
   await p.getByRole('link',{name:'从少到多',exact:true}).waitFor()
   await p.waitForTimeout(300)
   await capture(p,'menu-'+w)
   await p.keyboard.press('Escape')
   await p.locator('select[name=publication]').selectOption('locked')
   await p.getByRole('button',{name:'查询'}).click()
   await p.waitForFunction(()=>document.querySelectorAll('main li').length<14)
   assert.equal(await p.locator(list+' li').count(),db.directory.members.filter(m=>m.publication.state==='locked').length)
   await p.getByRole('link',{name:'重置'}).click()
   await p.waitForFunction(()=>document.querySelectorAll('main li').length===14)
 }
 for(const page of [old,p]){
   await size(page,1440)
   await page.getByRole('link',{name:'查看许知夏的合拍分数详情'}).click()
   await page.locator('#peer-score-summary-title').waitFor()
   const prefix=page===old?'old':'new'
   const summary=page.locator('[aria-labelledby="peer-score-summary-title"]')
   await summary.screenshot({path:path(prefix+'-summary.png')})
   await capture(page,prefix+'-detail')
   const activities=page.locator('#peer-score-reviews details').first()
   await activities.locator('summary').click()
   await activities.screenshot({path:path(prefix+'-rounds.png')})
   await size(page,390)
   await summary.screenshot({path:path(prefix+'-summary-mobile.png')})
   if(page===p){
     assert.equal(await activities.getByText('计入参与',{exact:true}).count(),4)
     assert((await summary.innerText()).includes('3 场'))
     assert((await summary.innerText()).includes('4 场'))
     await page.getByRole('link',{name:'返回合拍分数名单'}).click()
     await page.getByRole('link',{name:'查看沈川的合拍分数详情'}).click()
     await activities.locator('summary').click()
     await activities.getByText('不计参与 · 未成行').waitFor()
     await size(page,1320)
     await activities.screenshot({path:path('examples.png')})
   }
 }
 assert.deepEqual(errors,[])
 assert.deepEqual(problems,[])
 console.log('PASS database order x2 directions x2 counts x2 devices, filters, detail, layout, no network.')
}finally{await browser.close()}
