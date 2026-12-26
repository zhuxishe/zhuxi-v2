// Annotate the rendered DOM in a separate browser context. No app CSS is changed.
import { chromium } from '@playwright/test'
import { fileURLToPath } from 'node:url'
const dest=new URL('../../output/admin-participation-20261226/',import.meta.url)
const path=file=>fileURLToPath(new URL(file,dest))
const b=await chromium.launch()
const ctx=await b.newContext({viewport:{width:1350,height:1000},reducedMotion:'reduce'})
await ctx.route(/^https?:/,r=>r.abort())
const board=await ctx.newPage()
const selectors={bar:'[aria-label="按列排序和筛选"]',rows:'ul[aria-label="合拍分数成员名单"] li',summary:'[aria-labelledby="peer-score-summary-title"]'}
const frame=async(p,sel,left,right=left)=>{
  await p.evaluate(({sel,left,right})=>{
    const a=document.querySelectorAll(sel)[left].getBoundingClientRect()
    const z=document.querySelectorAll(sel)[right].getBoundingClientRect()
    const marker=document.createElement('div')
    marker.className='preview-outline'
    Object.assign(marker.style,{position:'fixed',zIndex:100,pointerEvents:'none',top:a.y-3+'px',left:a.x-3+'px',
      width:z.right-a.left+6+'px',height:z.bottom-a.top+6+'px',border:'2px solid #e22020'})
    document.body.appendChild(marker)
  },{sel,left,right})
}
const clear=p=>p.evaluate(()=>document.querySelectorAll('.preview-outline').forEach(e=>e.remove()))
async function pair(name,items,vertical=false){
  const w=items.map(i=>i.data.readUInt32BE(16))
  const width=(vertical?Math.max(...w):w[0]+w[1]+16)+32
  await board.setViewportSize({width,height:920})
  await board.setContent(`<!DOCTYPE html><meta charset="utf-8"><style>body{margin:0;background:#edefeb;font:600 16px "PingFang SC",sans-serif;color:#1b4835}main{padding:15px 16px 16px;display:flex;gap:16px;flex-direction:${vertical?'column':'row'}}img{display:block;margin-top:9px;outline:1px solid #dbddd9}</style><main>${items.map(i=>`<div>${i.title}<img src="data:image/png;base64,${i.data.toString('base64')}"></div>`).join('')}</main>`)
  await board.locator('main').screenshot({path:path(name+'.png')})
}
try{
 const lists=[],cards=[],mobiles=[],histories=[]
 for(const old of [true,false]){
   const title=old?'修改前':'修改后'
   const p=await ctx.newPage()
   p.setDefaultTimeout(4200)
   await p.goto(new URL(old?'修改前.html':'后台预览.html',dest).href)
   await p.locator(selectors.bar).waitFor()
   await p.evaluate(()=>document.fonts.ready)
   const bar=await p.locator(selectors.bar).boundingBox()
   const bottom=await p.locator(selectors.rows).nth(2).boundingBox()
   const left=await p.locator(selectors.bar+' button').nth(2).boundingBox()
   const right=await p.locator(selectors.bar+' button').nth(old?2:3).boundingBox()
   await p.evaluate(({left,right,bar,bottom})=>{
     const el=document.createElement('div')
     el.className='preview-outline'
     Object.assign(el.style,{position:'fixed',zIndex:99,pointerEvents:'none',border:'2px solid #e22020',
       top:bar.y+3+'px',left:left.x-3+'px',width:right.x+right.width-left.x+6+'px',height:bottom.y+bottom.height-bar.y-7+'px'})
     document.body.appendChild(el)
   },{left,right,bar,bottom})
   lists.push({title,data:await p.screenshot({clip:{x:bar.x,y:bar.y,width:bar.width,height:bottom.y+bottom.height-bar.y}})})
   await clear(p)
   await p.setViewportSize({width:390,height:940})
   await p.waitForTimeout(300)
   await frame(p,selectors.bar+' button',2,old?2:3)
   const first=await p.locator(selectors.rows).first().boundingBox()
   await frame(p,selectors.rows+':first-child dl>div',1,old?1:2)
   mobiles.push({title,data:await p.screenshot({clip:{x:0,y:0,width:390,height:first.y+first.height+1}})})
   await p.setViewportSize({width:1350,height:1000})
   await p.waitForTimeout(300)
   await clear(p)
   await p.getByRole('link',{name:'查看许知夏的合拍分数详情'}).click()
   await p.locator(selectors.summary).waitFor()
   await p.locator(selectors.summary).evaluate(el=>el.scrollIntoView({block:'center'}))
   await p.waitForTimeout(250)
   await frame(p,selectors.summary+' dl>div',2,old?2:3)
   cards.push({title,data:await p.locator(selectors.summary).screenshot()})
   await clear(p)
   const events=p.locator('#peer-score-reviews details').first()
   await events.locator('summary').click()
   if(!old)await events.locator('article').evaluateAll(rows=>rows.forEach(row=>{
     const tag=row.querySelector('div>span')
     tag.style.outline='2px solid #e22020'
   }))
   histories.push({title,data:await events.screenshot()})
   await p.close()
 }
 await pair('桌面名单对比',lists,true)
 await pair('手机名单对比',mobiles)
 await pair('统计卡片对比',cards,true)
 await pair('逐场参与对比',histories,true)
}finally{await b.close()}
