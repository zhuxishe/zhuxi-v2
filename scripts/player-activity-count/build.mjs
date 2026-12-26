// Embed actual React components and the same isolated responses as the SQL test.
// Mini-program preview uses DOM equivalents of View/Text and a 750-unit canvas.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { readFileSync,writeFileSync } from 'node:fs'
import { resolve,relative } from 'node:path'
import { fileURLToPath } from 'node:url'
const root=fileURLToPath(new URL('../../',import.meta.url))
const out=resolve(root,'output/player-activity-count-20261226')
const require=createRequire(resolve(root,'package.json'))
const {build}=createRequire(require.resolve('vitest'))('esbuild')
const postcss=createRequire(require.resolve('@tailwindcss/postcss'))('postcss')
const sass=createRequire(resolve(root,'packages/miniprogram/package.json'))('sass')
const from=resolve(root,'src/app/globals.css')
const css=await postcss([require('@tailwindcss/postcss')({base:root})]).process(readFileSync(from,'utf8'),{from})
const ref='2a6f1476a3d4a06b1e0aae41e570c90c5efb86af'
const read=p=>readFileSync(resolve(root,p),'utf8')
const prior=p=>execFileSync('git',['show',ref+':'+p],{encoding:'utf8',cwd:root})
const changes=new Set(execFileSync('git',['diff','--name-only',ref,'--','src','packages/miniprogram/src'],{encoding:'utf8',cwd:root}).split('\n'))
const shims={
  'next/link':`import React from 'react';export default function Link({children,prefetch,href,scroll,...props}){return React.createElement('a',{...props,href:'#',onClick:e=>{e.preventDefault();if(href?.includes('/profile/stats'))window.change({view:'stats'})}},children)}`,
  'next/image':"export default ()=>null",
  'next/navigation':"export const notFound=()=>{throw Error('Missing')};export const useRouter=()=>({push(){},refresh(){}})",
  'next-intl/server':`import {useTranslations} from 'next-intl';export const getLocale=async()=>window.lang;export const getTranslations=async ns=>useTranslations(ns)`,
  'next-intl':`import zh from '@/messages/zh.json';import ja from '@/messages/ja.json';export const useLocale=()=>window.lang
    export function useTranslations(ns){const getter=k=>[ns,k].join('.').split('.').reduce((v,key)=>v[key],window.lang==='ja'?ja:zh)
    const t=(k,v={})=>getter(k).replace(/\\{(\\w+)\\}/g,(_,key)=>v[key]);t.raw=getter;return t}`,
  '@/lib/supabase/server':`export const createClient=async()=>({rpc:async name=>({data:window.rpc(name),error:null})})`,
  '@/lib/auth/admin':'export const requireSuperAdmin=async()=>{}',
  '@/lib/auth/verified-user':'export const getVerifiedUser=async()=>null',
  '@/lib/auth/community':'export const requireCommunityAccess=async()=>({memberId:"self"})',
  '@/lib/auth/player':'export const requirePlayer=async()=>({memberId:window.sample.me.member_id})',
  '@/lib/community/queries/profiles':`import {fetchCommunityMemberProfileMetrics} from '@/lib/profile/queries'
    export const fetchCommunityPublicProfile=async({profileId})=>({profile:{id:profileId,nickname:window.sample.name,avatarKind:'preset',presetAvatar:'bamboo',joinedAt:'2026-10-01'},metrics:await fetchCommunityMemberProfileMetrics(profileId),treeholes:[],photos:[]})`,
  '@/lib/queries/activities':`export const fetchMemberStats=async()=>({review_count:0,avg_review_score:null});export const fetchPlayerActivities=async()=>[]`,
  '@tarojs/components':"export const Text='span',View='div'",
  '@tarojs/taro':"import {useEffect} from 'react';export const useDidShow=f=>useEffect(f,[]);export default {}",
  '../../lib/auth':'export const requireAuth=()=>true',
  '../../lib/member':'export const getMemberId=async()=>window.sample.me.member_id',
  '../../lib/supabase':"export const supabaseQuery=async name=>name==='activity_records'?[]:window.rpc(name.slice(4))",
}
for(const old of [true,false]){
  const version=old?'before':'after'
  const data=read(out+'/'+version+'.json')
  const bundle=await build({
    stdin:{contents:'const samples='+data+';\n'+read('scripts/player-activity-count/view.txt'),resolveDir:root,loader:'tsx'},
    // Resolve the Taro components against the renderer used by the preview only.
    alias:{react:resolve(root,'node_modules/react')},
    platform:'browser',format:'iife',bundle:true,minify:true,jsx:'automatic',write:false,
    define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'offline',setup(builder){
      builder.onResolve({filter:/.*/},a=>Object.hasOwn(shims,a.path)?{path:a.path,namespace:'demo'}:undefined)
      builder.onLoad({filter:/.*/,namespace:'demo'},a=>({contents:shims[a.path],resolveDir:root}))
      builder.onLoad({filter:/\.scss$/},()=>({contents:'',loader:'js'}))
      builder.onLoad({filter:/\.(tsx?|json)$/},a=>{
        const p=relative(root,a.path)
        if(!p.startsWith('src/')&&!p.startsWith('packages/miniprogram/src/'))return
        if(old&&changes.has(p))return {contents:prior(p),loader:p.split('.').pop()}
        const source=read(a.path)
        if(!/^['"]use server['"]/m.test(source))return
        return {contents:[...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(([,n])=>'export const '+n+'=async()=>({success:false})').join('\n'),loader:'ts'}
      })
    }}]
  })
  const styles=['profile/index','profile/RecentActivitiesCard','activities/index'].map(name=>{
    const p='packages/miniprogram/src/pages/'+name+'.scss'
    return sass.compileString('.mini{'+(old?prior(p):read(p))+'}').css.replace(/(\d+(?:\.\d+)?)px/g,(_,n)=>Number(n)/2+'px')
  }).join('\n')
  writeFileSync(resolve(out,version+'.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>活动次数 · ${old?'修改前':'修改后'}</title>
    <style>${css.css}\n${styles}\n${read('scripts/player-activity-count/view.css')}</style><div id="root"></div>
    <script>${bundle.outputFiles[0].text.replaceAll('</script','<\\/script')}</script></html>`)
}
