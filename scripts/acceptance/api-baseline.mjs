#!/usr/bin/env node
/** Tracks public export maps and emitted declarations. A change is a review gate, not automatically a breaking change. */
import {readFileSync,readdirSync,existsSync,writeFileSync} from 'node:fs'
import {resolve,join,relative} from 'node:path'
import {createHash} from 'node:crypto'
const [mode,repoArg,baselineArg]=process.argv.slice(2)
if(!['capture','check'].includes(mode)||!repoArg||!baselineArg){console.error('Usage: node tools/api-baseline.mjs capture|check <repo> <baseline.json>');process.exit(2)}
const repo=resolve(repoArg), out=resolve(baselineArg), result={format:1,packages:{}}
const sha=s=>createHash('sha256').update(s).digest('hex')
for(const e of readdirSync(join(repo,'packages'),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
 if(!e.isDirectory())continue
 const dir=join(repo,'packages',e.name), p=join(dir,'package.json');if(!existsSync(p))continue
 const pkg=JSON.parse(readFileSync(p,'utf8'));if(pkg.private||!pkg.exports)continue
 const dist=join(dir,'dist');if(!existsSync(dist))throw Error('Build first: '+dist)
 const declarations={}
 function scan(d){for(const entry of readdirSync(d,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const f=join(d,entry.name);if(entry.isDirectory())scan(f);else if(/\.d\.(ts|mts|cts)$/.test(f)&&!/[\\/]__tests__[\\/]/.test(f)){const rel=relative(dir,f).replaceAll('\\','/');declarations[rel]=sha(readFileSync(f,'utf8').replace(/\r\n/g,'\n'))}}}
 scan(dist);if(!Object.keys(declarations).length)throw Error('No declarations: '+dir)
 result.packages[pkg.name]={exports:pkg.exports,declarations}
}
if(!Object.keys(result.packages).length)throw Error('No public packages found')
const serialized=JSON.stringify(result,null,2)+'\n'
if(mode==='capture'){writeFileSync(out,serialized);console.log('Captured '+out)}else{const previous=JSON.parse(readFileSync(out,'utf8'));if(JSON.stringify(previous)!==JSON.stringify(result)){for(const key of new Set([...Object.keys(previous.packages),...Object.keys(result.packages)])){if(JSON.stringify(previous.packages[key])!==JSON.stringify(result.packages[key]))console.error('Public declaration/export review required: '+key)}process.exitCode=1}else console.log('API baseline matches')}
