// Build both sides of the offline comparison from the same isolated database.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
const root=fileURLToPath(new URL('../../',import.meta.url))
const dest=resolve(root,'output/admin-participation-20261226')
const require=createRequire(resolve(root,'package.json'))
const {build}=createRequire(require.resolve('vitest'))('esbuild')
const postcss=createRequire(require.resolve('@tailwindcss/postcss'))('postcss')
const from=resolve(root,'src/app/globals.css')
const css=await postcss([require('@tailwindcss/postcss')({base:root})]).process(readFileSync(from,'utf8'),{from})
const shims={
  'next/link':`import React from 'react'
    export default function Link({href,children,prefetch,scroll,replace,onClick,...props}){
      return React.createElement('a',{...props,href:'#',onClick:e=>{e.preventDefault();onClick?.(e);window.route(href)}},children)
    }`,
  'next/navigation':'export const usePathname=()=>"/admin/peer-scores"',
  '@/lib/auth/admin':'export const requireSuperAdmin=()=>{}',
  '@/lib/supabase/server':'export const createClient=()=>{throw Error("offline")}',
  '@/app/admin/login/actions':'export const logoutAdmin=()=>{}',
  '@/app/admin/peer-scores/actions':'export const savePeerPublication=async()=>({success:false,error:"离线预览不保存改动。"})',
}
const base='4ce96a4'
const changed=new Set(execFileSync('git',['diff','--name-only',base,'--','src'],{cwd:root,encoding:'utf8'}).split('\n'))
for(const old of [false,true]){
  const data=readFileSync(resolve(dest,old?'old.json':'new.json'),'utf8')
  const bundle=await build({
    stdin:{contents:'const sample='+data+';\n'+readFileSync(resolve(root,'scripts/peer-participation/view.txt'),'utf8'),resolveDir:root,loader:'tsx'},
    write:false,platform:'browser',format:'iife',jsx:'automatic',bundle:true,minify:true,
    define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'offline',setup(builder){
      builder.onResolve({filter:/.*/},args=>Object.hasOwn(shims,args.path)?{path:args.path,namespace:'demo'}:undefined)
      builder.onLoad({filter:/.*/,namespace:'demo'},args=>({contents:shims[args.path],resolveDir:root}))
      builder.onLoad({filter:/\.tsx?$/},args=>{
        const p=relative(root,args.path)
        if(old&&changed.has(p))return {contents:execFileSync('git',['show',base+':'+p],{cwd:root,encoding:'utf8'}),loader:'tsx'}
      })
    }}]
  })
  const script=bundle.outputFiles[0].text.replaceAll('</script','<\\/script')
  const name=old?'修改前':'后台预览'
  writeFileSync(resolve(dest,name+'.html'),`<!DOCTYPE html><html lang="zh"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>合拍分数 · ${name}</title>
    <style>${css.css}
      html,body{height:100%;overflow:hidden}body{margin:0;font-family:"PingFang SC","Hiragino Sans GB",sans-serif}button,summary{cursor:pointer}
    </style><div id="root"></div><script>${script}</script></html>`)
}
