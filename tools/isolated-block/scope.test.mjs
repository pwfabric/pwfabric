import { createPlacement } from './scope.mjs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const hash = value => 'sha256:'+createHash('sha256').update(value).digest('hex')
export function fixture(source,profile='compute-js/1',kind='block',extra={}) {
 const identity={appId:'test',packId:'@example/card',packVersion:'1.0.0',atomId:'card',kind,
 sourceDigest:hash('source'),closureDigest:hash('closure'),placementId:'item'}
 const request={atomId:'card',kind,profile,requiredGrants:['read']}
 const pin={...identity,artifactDigest:hash(source),mode:'isolated',profile,grants:['read'],policyEpoch:1}
 return createPlacement({identity,request,source,policy:()=>({epoch:1,pins:[pin]}),project:()=>({label:'public'}),
 catalog:{read:{effect:'read',read:async x=>x,project:x=>x.label}},current:()=>1,...extra})
}
const js='JSON.stringify({kind:"text",text:JSON.parse(publicJSON).label})'
for(const kind of ['block','handler','capability']) {
 const slot=fixture(js,'compute-js/1',kind)
 assert.equal((await slot.evaluate()).text,'public')
 await slot.close()
 await assert.rejects(slot.evaluate())
 console.log('PASS compute and revoke',kind)
}
for(const kind of ['connector','provider']) {
 const slot=fixture('{"operation":"read"}','broker/1',kind)
 assert.equal(await slot.evaluate(),'public')
 await slot.close()
 await assert.rejects(fixture('{"operation":"unknown"}','broker/1',kind).evaluate())
 console.log('PASS broker',kind)
}
for(const bad of ['dom/1','compute-wasm/1','unknown']) assert.throws(()=>fixture(js,bad))
for(const bad of ['{"kind":"html"}','{"kind":"control","action":"read"}']) await assert.rejects(fixture(bad,'view/1').evaluate())
const slot=fixture('for(;;){}')
const job=slot.evaluate()
await slot.close()
await assert.rejects(job)
console.log('PASS forbidden profiles, invalid controls, cancellation')
const mem=process.memoryUsage().heapUsed
for(let i=0;i<1000;i++) {
 const s=fixture('{"kind":"text","text":"hello"}','view/1')
 assert.equal((await s.evaluate()).text,'hello')
 await s.close()
}
global.gc?.()
console.log('PASS 1000 view placements',mem,process.memoryUsage().heapUsed)
