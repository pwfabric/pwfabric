import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

// Resolve only declared public names from the same workspace as an installed CLI.
const cli = createRequire(new URL('../../packages/cli/package.json', import.meta.url))
const load = name => import(pathToFileURL(cli.resolve(name)).href)
const { packFromRecord, validatePack, packContent } = await load('@pwfabric/pack')
const { RUNTIME_CONTRACT } = await load('@pwfabric/contracts')
assert.equal(RUNTIME_CONTRACT, '5.6')
const valid = {id:'@pwpack/check/fixture', version:'1.0.0', formatVersion:'1.3',runtime:'5'}
const make = (options,files={})=>packFromRecord({'pwpack.json':JSON.stringify({...valid,...options}),...files})
for (const runtime of ['5','5.0','5.1','5.2','5.3','5.4','5.5','5.6']) assert.equal(validatePack(make({runtime})).ok,true)
for (const patch of [{runtime:'4'},{runtime:'5.7'},{runtime:undefined},{formatVersion:'1.2'},{formatVersion:'2.0'},{formatVersion:undefined}]) {
  assert.equal(validatePack(make(patch)).ok,false,JSON.stringify(patch))
}
for (const family of ['blocks','capabilities','connectors','providers','appearance','patterns','icons','surfaces','auth','lib']) {
  const old=family+'/old.ts'
  const source=make({}, {[old]:'', 'atoms/lib/current.ts':''})
  assert.ok(validatePack(source).issues.some(i=>i.severity==='error' && i.code==='LAYOUT_MIXED'),family)
  assert.equal(packContent(source).files.has(old),false)
}
console.log('PASS v5 public pack positive, incompatible version and mixed layout fixtures')
