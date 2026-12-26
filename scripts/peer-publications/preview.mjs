// Offline review only. Bundle the real components, replacing server I/O with in-memory fixtures.
import { createRequire } from 'node:module'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../',import.meta.url))
const require = createRequire(resolve(root,'package.json'))
const { build } = createRequire(require.resolve('vitest'))('esbuild')
const postcss = createRequire(require.resolve('@tailwindcss/postcss'))('postcss')
const tailwind = require('@tailwindcss/postcss')
const dest = resolve(root, 'output/peer-publications-20261226')
mkdirSync(dest,{recursive:true})
const shims = {
  'next/link': `import React from 'react';export default function Link({href,children,prefetch,scroll,replace,...props}){
    return React.createElement('a',{...props,href:'#',onClick:e=>{e.preventDefault();window.previewLink(href)}},children)}`,
  'next/image': "export default function Image(){return null}",
  'next/navigation': "export function notFound(){throw Error('profile missing')}export const useRouter=()=>({refresh(){},push(){}})",
  'next-intl/server': "export const getLocale=async()=>window.demoLocale",
  'next-intl': `import zh from '@/messages/zh.json';import ja from '@/messages/ja.json'
    export const useLocale=()=>window.demoLocale
    export const useTranslations=(scope)=>(key,values={})=>{
      let v=useLocale()==='ja'?ja:zh
      for(const s of [scope,key].join('.').split('.'))v=v[s]
      return v.replace(/\\{(\\w+)\\}/g,(_,k)=>values[k])
    }`,
  '@/lib/auth/community': 'export const requireCommunityAccess=async()=>({memberId:"self"})',
  '@/lib/community/queries/profiles': 'export const fetchCommunityPublicProfile=async()=>window.demoProfile',
  '@/lib/auth/admin': 'export const requireSuperAdmin=()=>{}',
  '@/lib/supabase/server': 'export const createClient=()=>{throw Error("offline")}',
  '@/app/admin/peer-scores/actions': 'export const savePeerPublication=async input=>window.demoSave(input)',
}
const bundle = await build({
  stdin:{contents:readFileSync(resolve(root,'scripts/peer-publications/preview.txt'),'utf8'),resolveDir:root,loader:'tsx'},
  platform:'browser',format:'iife',bundle:true,minify:true,jsx:'automatic',write:false,
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'offline',setup(builder){
    builder.onResolve({filter:/.*/},args=>Object.hasOwn(shims,args.path)?{path:args.path,namespace:'demo'}:undefined)
    builder.onLoad({filter:/.*/,namespace:'demo'},args=>({contents:shims[args.path],resolveDir:root}))
    builder.onLoad({filter:/\.tsx?$/},args=>{
      const code=readFileSync(args.path,'utf8')
      if(!/^['"]use server['"]/m.test(code)) return
      return {contents:[...code.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(([,n])=>
        'export async function '+n+'(){return {success:false,error:"本地预览"}}').join('\n'),loader:'ts'}
    })
  }}]
})
const from=resolve(root,'src/app/globals.css')
const css=await postcss([tailwind({base:root})]).process(readFileSync(from,'utf8'),{from})
const script=bundle.outputFiles[0].text.replaceAll('</script','<\\/script')
writeFileSync(resolve(dest,'预览.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>竹溪社 · 合拍分本地预览</title><style>${css.css}
body{margin:0;font-family:"PingFang SC","Hiragino Sans GB",sans-serif}button,summary{cursor:pointer}
#tools{padding:14px 18px;background:#18392f;color:#fff;display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:13px}
#tools button{border-radius:8px;padding:6px 10px;color:white;background:#ffffff16}
#tools button[aria-pressed=true]{color:#163629;background:#e7ecd5}
#tools small{font-size:12px;color:#c5d8d1;margin-left:auto}
#player{max-width:420px;margin:auto}#player>div{padding:18px 16px}
</style><div id="root"></div><script>${script}</script></html>`)
