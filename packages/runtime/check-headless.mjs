import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
registerHooks({ resolve(id, ctx, next) {
  if (/^react(?:-dom)?($|\/)/.test(id)) throw Error('Unexpected React import')
  return next(id,ctx)
}})
const { createSurfaceEventBus, createInteractionRuleEngine, createStateStore,
  createStateDataSource, executeSurfaceAction, resolveFormWriteTarget, resolvePath } =
  await import('@pwfabric/runtime/headless')
const bus = createSurfaceEventBus()
const rules = createInteractionRuleEngine()
const store = createStateStore({slide:1})
const data = createStateDataSource('current','slide',store)
const effects = {persistNow(){}, setStateValue:(key,value)=>store.set(key,value)}
const history = []
store.subscribe('slide', value=>history.push(value))
rules.register({id:'select', trigger:'select', guard:event=>event.payload.index>0,
  action:event=>executeSurfaceAction(effects,{type:'setState',key:'slide',value:event.payload.index})})
const detach = rules.attach(bus)
for (const index of [-1,5]) bus.emit({type:'select',payload:{index}})
detach()
bus.emit({type:'select',payload:{index:6}})
assert.deepEqual(history,[5])
assert.equal(resolvePath({surface:{slide:await data.fetch()}},'surface.slide'),5)
assert.deepEqual(resolveFormWriteTarget('PATCH', [{id:'record'}]),{method:'PATCH',recordId:'record'})
assert.equal(resolveFormWriteTarget('PATCH', []).method,'POST')
console.log('PASS public headless entry, React blocked, event guard, action, state, data, path, form write targeting, detach')
