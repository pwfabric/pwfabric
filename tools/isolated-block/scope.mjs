import { compileNumericWasm } from './wasm.mjs'
import { createHash } from 'node:crypto'
import { decideExecution } from '../../packages/contracts/dist/fabric/isolation.js'
import { renderText } from './index.mjs'

function check(condition) {
  if (!condition) throw Error('execution denied')
}
function view(node, grants, depth = 1, budget = { nodes: 0 }) {
  check(depth <= 6 && ++budget.nodes <= 64 && node && Object.keys(node).length === 2)
  switch (node.kind) {
    case 'text':
      check(typeof node.text === 'string' && node.text.length > 0 && node.text.length <= 512)
      return { kind: 'text', text: node.text }
    case 'control':
      check(grants.includes(node.action))
      return { kind: 'control', action: node.action }
    case 'stack':
      check(Array.isArray(node.children) && node.children.length > 0 && node.children.length <= 16)
      return { kind: 'stack', children: node.children.map(n => view(n, grants, depth+1, budget)) }
    default: throw Error('invalid view')
  }
}

// One trusted host binding per placement. Only the host supplies the policy,
// input projection, operation catalog and lifecycle generation.
export function createPlacement({ identity, request, source, policy, project, catalog, current, signal }) {
  check(typeof source === 'string' && Buffer.byteLength(source) <= 32768)
  const observed = Object.freeze({ ...identity, artifactDigest: 'sha256:' + createHash('sha256').update(source).digest('hex') })
  const controller = new AbortController()
  const generation = current()
  const epoch = policy().epoch
  const needs = structuredClone(request)
  const pending = new Set()
  let closing
  let calls = []
  function authorize() {
    const active = policy()
    check(!controller.signal.aborted && generation === current() && epoch === active.epoch)
    const decision = decideExecution(observed, needs, active.pins, new Set(['view/1','compute-js/1','compute-wasm/1','broker/1']),epoch)
    check(decision.mode === 'isolated')
    return decision.pin
  }
  function close() {
    if (!closing) {
      signal?.removeEventListener('abort',close)
      controller.abort()
      closing = Promise.allSettled([...pending]).then(() => undefined)
    }
    return closing
  }
  signal?.throwIfAborted()
  const wasm = authorize().profile === 'compute-wasm/1' ? compileNumericWasm(source) : null
  signal?.addEventListener('abort',close,{once:true})
  async function execute() {
    const pin = authorize()
    const now = performance.now()
    calls = calls.filter(t => now-t < 1000)
    check(!pending.size && calls.length < 10)
    calls.push(now)
    const input = project(pin.grants)
    check(Buffer.byteLength(JSON.stringify(input)) <= 8192)
    if (wasm) return wasm(input)
    const operation = name => {
      check(pin.grants.includes(name) && Object.hasOwn(catalog,name))
      return catalog[name]
    }
    if (pin.profile === 'broker/1') {
      const descriptor = JSON.parse(source)
      check(Object.keys(descriptor).length === 1 && typeof descriptor.operation === 'string')
      const op = operation(descriptor.operation)
      check(op.effect === 'read')
      const deadline = AbortSignal.any([controller.signal,AbortSignal.timeout(3000)])
      const response = await new Promise((resolve,reject) => {
        const abort = () => reject(Error('operation expired'))
        deadline.throwIfAborted()
        deadline.addEventListener('abort',abort,{once:true})
        Promise.resolve().then(()=>op.read(input,deadline)).then(resolve,reject)
          .finally(()=>deadline.removeEventListener('abort',abort))
      })
      authorize()
      const data = JSON.stringify(op.project(response))
      check(Buffer.byteLength(data) <= 8192)
      return JSON.parse(data)
    }
    const result = pin.profile === 'view/1' ? JSON.parse(source) :
      JSON.parse(await renderText(source,input,controller.signal))
    authorize()
    if (result.kind === 'value') {
      check(pin.profile === 'compute-js/1' && Object.keys(result).length === 2 && result.fields && Object.getPrototypeOf(result.fields) === Object.prototype)
      const fields = Object.entries(result.fields)
      check(fields.length <= 16 && fields.every(([k,v]) => /^[a-z][a-z0-9_]{0,63}$/.test(k) &&
        !['constructor','prototype'].includes(k) && (typeof v === 'boolean' || Number.isSafeInteger(v) || typeof v === 'string' && v.length <= 512)))
      return {kind:'value',fields:Object.fromEntries(fields)}
    }
    return view(result,pin.grants.filter(name => operation(name).effect === 'ui'))
  }
  return Object.freeze({ close, evaluate() {
    const job = execute()
    pending.add(job)
    const done = () => pending.delete(job)
    job.then(done,done)
    return job
  } })
}
