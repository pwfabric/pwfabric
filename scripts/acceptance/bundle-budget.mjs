#!/usr/bin/env node
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {gzipSync,brotliCompressSync} from 'node:zlib'
const [mode,repo,baseline,limit='5']=process.argv.slice(2)
if(!['capture','check'].includes(mode)||!repo||!baseline||!Number.isFinite(Number(limit))||Number(limit)<0){console.error('Usage: node tools/bundle-budget.mjs capture|check <repo> <baseline.json> [max-regression-percent=5]');process.exit(2)}
const files=['packages/runner/dist/embed.js','packages/runner/dist/runner.js','packages/runner/dist/static.js'];const result={format:1,files:{}}
for(const name of files){const b=readFileSync(join(resolve(repo),name));result.files[name]={raw:b.length,gzip:gzipSync(b,{level:9}).length,brotli:brotliCompressSync(b).length}}
if(mode==='capture'){writeFileSync(baseline,JSON.stringify(result,null,2)+'\n');console.log('Captured '+baseline)}else{const old=JSON.parse(readFileSync(baseline,'utf8'));for(const [name,m] of Object.entries(result.files))for(const [kind,n] of Object.entries(m)){const before=old.files?.[name]?.[kind];if(!Number.isFinite(before)||before<=0||n>before*(1+Number(limit)/100)){console.error(`${name} ${kind}: ${before} -> ${n} bytes; budget exceeded or missing baseline`);process.exitCode=1}}}
console.log(JSON.stringify(result,null,2))
