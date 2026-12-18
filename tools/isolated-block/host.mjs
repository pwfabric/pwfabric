import { createPlacement } from './scope.mjs'

// One instance per application. Revocation invalidates handles synchronously,
// before awaiting worker shutdown.
export function createIsolationHost({policy, catalog, signal}) {
  const entries = new Set()
  let tasks = 0, generation = 0, closed = false
  let calls = []
  const draining = new Set()
  function revoke() {
    generation++
    for (const binding of [...entries]) binding.close()
    return Promise.all([...draining]).then(() => undefined)
  }
  function close() {
    closed = true
    signal?.removeEventListener('abort',close)
    return revoke()
  }
  signal?.throwIfAborted()
  signal?.addEventListener('abort',close,{once:true})
  function open({identity, source, request, project}) {
    if (closed || entries.size >= 32) throw Error('placement unavailable')
    const slot = createPlacement({identity,source,request,project,catalog,policy,current:()=>generation})
    let ending
    const binding = Object.freeze({
      async evaluate() {
        const now = performance.now()
        calls = calls.filter(t => now-t < 1000)
        if (closed || ending || tasks >= 4 || calls.length >= 40) throw Error('placement unavailable')
        calls.push(now)
        tasks++
        try { return await slot.evaluate() } finally { tasks-- }
      },
      close() {
        if (!ending) {
          entries.delete(binding)
          ending = slot.close().finally(()=>draining.delete(ending))
          draining.add(ending)
        }
        return ending
      }
    })
    entries.add(binding)
    return binding
  }
  return Object.freeze({open,revoke,close,resources:()=>({placements:entries.size,tasks,draining:draining.size})})
}
