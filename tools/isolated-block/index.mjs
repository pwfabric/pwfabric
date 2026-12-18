// Optional host adapter. No guest module is imported in Node or in the renderer.
import { Worker } from 'node:worker_threads'

export async function renderText(source, input = {}, signal) {
  signal?.throwIfAborted()
  if (typeof source !== 'string' || Buffer.byteLength(source) > 32768) throw Error('invalid source')
  const json = JSON.stringify(input)
  if (!json || Buffer.byteLength(json) > 8192) throw Error('invalid public data')
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./guest.mjs', import.meta.url), {
      workerData: {source, json}, env: {}, execArgv: [],
      resourceLimits: {maxOldGenerationSizeMb: 48, stackSizeMb: 2}
    })
    const timer = setTimeout(()=>finish(null),3000)
    let done = false
    const abort = () => finish(null)
    signal?.addEventListener("abort",abort,{once:true})
    async function finish(value) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      try { await worker.terminate() } catch { reject(Error('termination failed')); return }
      if (typeof value !== 'string' || value.length > 2048) reject(Error('isolated block rejected'))
      else resolve(value)
    }
    worker.once('message',finish)
    worker.once('error',()=>finish(null))
    worker.once('exit',()=>finish(null))
  })
}
