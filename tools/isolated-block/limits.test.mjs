import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createIsolationHost} from './host.mjs'

const hash = value => 'sha256:'+createHash('sha256').update(value).digest('hex')
const source = '{"operation":"catalog"}'
const identity={appId:'catalog',packId:'@example/public',packVersion:'1.0.0',atomId:'price',kind:'connector',
 sourceDigest:hash(source),closureDigest:hash(source),placementId:'card'}
const request={atomId:'price',kind:'connector',profile:'broker/1',requiredGrants:['catalog']}
const pin={...identity,artifactDigest:hash(source),mode:'isolated',profile:'broker/1',grants:['catalog'],policyEpoch:8}
let epoch=8
let read=async () => ({value:'42',unrelated:'private'})
const host=createIsolationHost({policy:()=>({epoch,pins:[pin]}),catalog:{
 catalog:{effect:'read',read:(input,signal)=>read(input,signal),project:r=>r.value}
}})
const spec={identity,request,source,project:()=>({})}
const slot=host.open(spec)
assert.equal(await slot.evaluate(),'42')
read=async()=>({value:'x'.repeat(8193)})
await assert.rejects(slot.evaluate())
read=async()=>{epoch++;return {value:'old'}}
await assert.rejects(slot.evaluate())
assert.throws(()=>host.open(spec))
await host.close()
console.log('PASS response projection, byte cap, policy changed during call')
const other=createIsolationHost({policy:()=>({epoch:8,pins:[pin]}),catalog:{
 catalog:{effect:'read',read:()=>new Promise(()=>{}),project:r=>r}
}})
const active=other.open(spec)
const job=active.evaluate()
await other.close()
await assert.rejects(job)
assert.deepEqual(other.resources(),{placements:0,tasks:0,draining:0})
console.log('PASS abort with nonresponsive provider')
