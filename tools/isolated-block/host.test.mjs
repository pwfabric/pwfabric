import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createIsolationHost} from './host.mjs'

const hash = value => 'sha256:'+createHash('sha256').update(value).digest('hex')
const pins=[]
function binding(profile,source,kind='block'){
  const identity={appId:'example',packId:'@example/card',packVersion:'1.0.0',atomId:'card',kind,
    sourceDigest:hash(source),closureDigest:hash(source),placementId:'slot_'+pins.length}
  pins.push({...identity,artifactDigest:hash(source),mode:'isolated',profile,grants:[],policyEpoch:1})
  return {identity,request:{atomId:'card',kind,profile,requiredGrants:[]},source,project:()=>({x:21})}
}
const abort=new AbortController()
const host=createIsolationHost({policy:()=>({epoch:1,pins}),catalog:{},signal:abort.signal})
const wasm=Buffer.from('0061736d0100000001060160017f017f030201000707010372756e00000a09010700200041026c0b','hex')
const double=host.open(binding('compute-wasm/1',wasm.toString('base64'),'handler'))
assert.equal((await double.evaluate()).fields.result,42)
assert.throws(()=>host.open(binding('compute-wasm/1',Buffer.concat([wasm,Buffer.alloc(1)]).toString('base64'))))
console.log('PASS bounded WASM numeric host, invalid encoding refused')
const active=Array.from({length:5},()=>host.open(binding('compute-js/1','for(;;){}')))
const jobs=active.slice(0,4).map(a=>a.evaluate())
await assert.rejects(active[4].evaluate())
const settled=Promise.allSettled(jobs)
await host.revoke()
assert.ok((await settled).every(r=>r.status==='rejected'))
await assert.rejects(double.evaluate())
assert.deepEqual(host.resources(),{placements:0,tasks:0,draining:0})
console.log('PASS aggregate task cap and revocation')
const spec=binding('view/1','{"kind":"text","text":"public"}')
for(let i=0;i<32;i++)host.open(spec)
assert.throws(()=>host.open(spec))
abort.abort()
await host.close()
assert.throws(()=>host.open(spec))
assert.deepEqual(host.resources(),{placements:0,tasks:0,draining:0})
console.log('PASS placement limit, signal teardown and closed host')
