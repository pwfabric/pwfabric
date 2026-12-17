import assert from 'node:assert/strict'
import { renderText } from './index.mjs'
const a = await renderText('globalThis.local = 7; JSON.parse(publicJSON).label',{label:'Approved data'})
assert.equal(a,'Approved data')
console.log('PASS explicit input')
const globals = await renderText('[typeof local,typeof document,typeof process,typeof require,typeof fetch,typeof WebSocket,typeof parentPort,typeof localStorage].join(",")')
assert.equal(globals, Array(8).fill('undefined').join(','))
console.log('PASS fresh realm, no browser or Node capabilities')
for (const [name,body] of Object.entries({
  parent:'parent.document.title',
  network:'fetch("https://example.invalid")',
  storage:'localStorage.getItem("test")',
  oversized:'"a".repeat(2049)',
  nontext:'({type:"write"})',
  timeout:'for(;;){}'
})) {
  await assert.rejects(renderText(body),/isolated block rejected/)
  console.log('PASS rejected',name)
}
assert.equal(await renderText('"alive"'),'alive')
console.log('PASS recovery')
