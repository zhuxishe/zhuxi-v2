import {readFileSync,writeFileSync} from 'node:fs'
const dest=new URL('../../output/player-activity-count-20261226/',import.meta.url)
const read=f=>readFileSync(new URL(f,dest),'utf8')
const html=['before','after'].map(v=>read(v+'.html'))
const records=JSON.parse(read('after.json'))
const page=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>竹溪社 · 玩家活动次数核对</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#eff2ed;color:#193a30;font:14px/1.6 system-ui,"PingFang SC",sans-serif}
header{background:#143d33;color:white;padding:16px 5vw;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap}
header b{font-size:18px}header span{font-size:12px;color:#d6e7dd}
main{max-width:1020px;padding:18px;margin:auto}nav,section{display:flex;align-items:center;flex-wrap:wrap;gap:7px}
button,select{font:inherit;cursor:pointer;border:1px solid #c9d5cc;background:white;color:#234836;border-radius:8px;padding:7px 14px}
button:hover{background:#e1eadf}button[aria-pressed=true]{color:white;background:#245e45;border-color:#245e45}
section{margin-top:14px;justify-content:space-between}aside{margin:10px 0 15px;color:#486155}input{accent-color:#245e45}
#pair{display:flex;justify-content:center;align-items:flex-start;gap:16px}
figure{margin:0;width:390px;min-width:0}figcaption{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:0 1px 8px;font-size:15px;font-weight:600}
iframe{display:block;width:100%;height:920px;border:0;background:#faf9f5;border-radius:14px;box-shadow:0 0 0 1px #d6ded7}
#pair[data-view=stats] iframe{height:580px}#pair[data-view=admin] figure{width:480px}
#pair[data-view=admin] iframe{height:910px}#pair[data-view=records] iframe,#pair[data-view=mini] iframe{height:575px}
#tip{font-size:12px;margin-top:16px;color:#5b7064}
@media(max-width:760px){#pair{flex-direction:column;align-items:center;gap:18px}main{padding:12px}figure{max-width:100%}button,select{padding:6px 10px}header b{font-size:16px}}
</style></head><body><header><b>竹溪社 · 活动次数核对</b><span>本地预览　/　模拟资料　/　未上线</span></header>
<main><nav>
<button value="overview">首页与两个主页</button><button value="stats">个人统计</button><button value="rules">合拍分说明</button>
<button value="mini">小程序资料</button><button value="records">小程序活动记录</button><button value="admin">后台说明</button>
</nav><section><select id="who" aria-label="示例成员"><option value="7">竹溪社官方 · 受评 1 场</option><option value="4">有参与，未受评</option><option value="1">已公开分数</option><option value="2">只有一位评价人</option><option value="3">取消后保留历史评价</option><option value="10">暂无活动</option></select>
<label><input type="checkbox" checked id="mark"> 红框标记变化</label>
<select id="lang" aria-label="语言"><option value="zh">中文</option><option value="ja">日本語</option></select></section>
<aside></aside>
<div id="pair">${['修改前','修改后'].map(label=>`<figure><figcaption>${label}<span></span></figcaption><iframe title="${label}"></iframe></figure>`).join('')}</div>
<p id="tip">页面使用实际组件和隔离数据库生成的示例。小程序在浏览器中模拟展示。红框仅供对比，不会出现在正式页面。</p>
</main><script>
const frames=[...document.querySelectorAll('iframe')], samples=${JSON.stringify(records)},source=${JSON.stringify(html).replaceAll('</script','<\\/script')};
const $=s=>document.querySelector(s)
let view='overview'
function draw(){
  const member=Number($('#who').value), data=samples[member], web=['overview','rules','stats'].includes(view)
  $('#lang').disabled=!web;$('#who').disabled=view==='admin'
  const lang=web?$('#lang').value:'zh',mark=$('#mark').checked
  $('#pair').dataset.view=view
  document.querySelectorAll('iframe').forEach(f=>{f.style.height=({overview:940,stats:660,rules:520,mini:540,records:605,admin:1200})[view]+'px'})
  document.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-pressed',b.value===view))
  $('aside').textContent=view==='admin'?'后台的两个数字和计算方式保持原样，只更新统计说明。':view==='rules'?'合拍分仍按有效受评场次判断。参与次数增加不会提前公开分数。':view==='records'?'新的参与记录与旧的出席明细分开，历史记录不会重复累加。':'同一示例 · 受评 '+data.rated+' 场，参与 '+data.participated+' 场。合拍分状态及数值保持不变。'
  document.querySelectorAll('figcaption span').forEach((el,i)=>el.textContent=view==='admin'?'':(i?'参与 ':'受评 ')+(i?data.participated:data.rated)+' 次')
  for(const f of frames){
    const w=f.contentWindow
    if(!w.change)continue
    w.document.querySelector('[data-slot=dialog-close]')?.click()
    w.change({member,lang,mark,view:view==='rules'?'overview':view}).then(()=>setTimeout(()=>{
      w.scrollTo(0,0)
      if(view==='rules')w.document.querySelector('#home button')?.click()
    },150))
  }
}
frames.forEach((f,i)=>{f.addEventListener('load',draw);f.srcdoc=source[i]})
$('nav').onclick=e=>{if(e.target.value){view=e.target.value;draw()}}
$('section').onchange=draw
</script></body></html>`
writeFileSync(new URL('活动次数对比.html',dest),page)
