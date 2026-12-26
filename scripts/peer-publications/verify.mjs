import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { writeFileSync } from 'node:fs'

const dest=new URL('../../output/peer-publications-20261226/',import.meta.url)
const path=file=>fileURLToPath(new URL(file,dest))
const errors=[]
const browser=await chromium.launch()
try {
  const page=await browser.newPage({viewport:{width:390,height:860},timezoneId:'Asia/Tokyo'})
  page.setDefaultTimeout(4000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(/^https?:/,r=>{errors.push('external request');r.abort()})
  await page.goto(new URL('预览.html',dest).href)
  await page.locator('#home').waitFor()
  assert.equal(await page.getByText('到场登记').count(),0)
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const capture=async (name,selector)=> {
    await page.evaluate(()=>document.fonts.ready)
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' horizontal overflow')
    if(selector) return page.locator(selector).screenshot({path:path(name+'.png'),animations:'disabled'})
    await page.screenshot({path:path(name+'.png'),animations:'disabled',fullPage:true})
  }
  for(const [button,label,key] of [['未开放','未开放','locked'],['累积中','累积中','accumulating'],['达标玩家','3.8','published']]){
    await click(button)
    await page.locator('#home').getByText(label,{exact:false}).first().waitFor()
    const count={locked:0,accumulating:1,published:3}[key]
    assert((await page.locator('#home').innerText()).includes('已参与 '+count+' 次活动'))
    for(const sel of ['#profile','#community']) assert((await page.locator(sel).innerText()).includes(count+' 次'))
    for(const id of ['home','profile','community']){
      const target=page.locator('#'+id+' [data-slot="dialog-trigger"]')
      assert((await target.innerText()).includes(label))
      await target.click()
      const dialog=page.getByRole('dialog')
      await dialog.waitFor()
      assert((await dialog.innerText()).includes('03:00'))
      if(!count)assert((await dialog.innerText()).includes('收到首条有效评价后'))
      if(id==='profile')await capture(key+'-rule','[role="dialog"]')
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
    }
    await capture(key,'#player')
    await capture(key+'-card','#profile')
  }
  // Show all three actual player renderings side by side in one review image.
  const comparison=await browser.newPage({viewport:{width:1218,height:844}})
  await comparison.goto(new URL('预览.html',dest).href)
  await comparison.locator('#player').waitFor()
  const cards=[]
  for(const label of ['未开放','累积中','达标玩家']) {
    await comparison.getByRole('button',{name:label,exact:true}).click()
    await comparison.locator('#home').getByText(label==='达标玩家'?'3.8 分':label,{exact:true}).waitFor()
    cards.push(await comparison.locator('#player').evaluate(el=>el.outerHTML))
  }
  await comparison.evaluate(markup=>{
    document.body.innerHTML='<main style="display:grid;grid-template-columns:repeat(3,390px);gap:12px;padding:12px;background:#deded5">'+markup.join('')+'</main>'
    document.querySelectorAll('#player').forEach(c=>c.style.width='390px')
    document.querySelectorAll('#community>div>section:not(:first-of-type)').forEach(s=>s.remove())
  },cards)
  await comparison.locator('main').screenshot({path:path('players.png')})
  await comparison.close()
  await click('日本語')
  await page.locator('#profile').getByText('相性スコア').waitFor()
  await capture('player-ja','#player')
  await click('中文')
  await page.setViewportSize({width:1220,height:920})
  await click('后台名单')
  await capture('directory','#root>div:nth-child(2)')
  await page.locator('select[name=publication]').selectOption('locked')
  await click('查询')
  await page.getByRole('link',{name:'查看小春的合拍分数详情'}).click()
  assert.equal(await page.getByRole('button',{name:'手动调整'}).count(),0)
  await click('后台名单')
  await page.getByRole('link',{name:'重置'}).click()
  await click('分数管理')
  const panel='section[aria-labelledby="publication-title"]'
  await capture('admin','#root>div:nth-child(2)')
  await click('手动调整')
  await page.locator('[name=score]').fill('4.2')
  await page.locator('[name=reason]').fill('复核活动记录后调整公开分数')
  await page.locator('[name=note]').fill('演示数据，仅用于本地预览。')
  await click('预览调整')
  await capture('editor',panel)
  await click('确认保存')
  await page.locator(panel+' summary').click()
  await capture('history',panel)
  await click('达标玩家')
  for(const id of ['home','profile','community'])await page.locator('#'+id).getByText('4.2',{exact:false}).first().waitFor()
  await click('分数管理')
  for(const [action,next] of [['暂停公开','累积中'],['恢复自动发布','3.8 分']]){
    await click(action)
    await page.locator('[name=reason]').fill('后台发布状态核验')
    await click('预览调整')
    await click('确认保存')
    await page.locator(panel+' dd').first().getByText(next).or(page.locator(panel+' dd').first().filter({hasText:next})).first().waitFor()
  }
  await page.setViewportSize({width:375,height:812})
  await click('手动调整')
  await capture('admin-mobile',panel)
  await click('后台名单')
  await capture('directory-mobile','#root>div:nth-child(2)')
  assert.deepEqual(errors,[])
  writeFileSync(path('browser-check.json'),JSON.stringify({states:3,playerTargets:9,actions:['manual','pause','auto'],errors},null,2))
  console.log('Browser checks passed')
} finally {await browser.close()}
