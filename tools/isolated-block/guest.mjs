import { parentPort, workerData } from 'node:worker_threads'
import { getQuickJS } from 'quickjs-emscripten'

const engine = await getQuickJS()
const runtime = engine.newRuntime()
runtime.setMemoryLimit(4 * 1024 * 1024)
runtime.setMaxStackSize(128 * 1024)
const end = performance.now() + 100
runtime.setInterruptHandler(() => performance.now() >= end)
const context = runtime.newContext()
try {
  const data = context.newString(workerData.json)
  context.setProp(context.global,'publicJSON',data)
  data.dispose()
  const result = context.evalCode('"use strict";\n' + workerData.source)
  if (result.error) { result.error.dispose(); parentPort.postMessage(null) }
  else {
    const value = result.value
    try {
      const text = context.typeof(value) === 'string' ? context.getString(value) : null
      parentPort.postMessage(text?.length <= 2048 ? text : null)
    } finally { value.dispose() }
  }
} finally { context.dispose(); runtime.dispose() }
