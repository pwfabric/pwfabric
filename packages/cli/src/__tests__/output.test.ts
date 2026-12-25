import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { transform } from 'esbuild'
import { describe, expect, it } from 'vitest'
import { printableText } from '../commands/lib/printable.js'
import { lineWriter } from '../output.js'

class Pipe extends EventEmitter {
  written: string[] = []
  isTTY?: boolean
  write(chunk: string): boolean {
    this.written.push(chunk)
    return true
  }
}

const failure = (code: string) => Object.assign(new Error(`write ${code}`), { code })

describe('lineWriter', () => {
  it('writes lines until the reader closes the pipe, then drops the rest', () => {
    const pipe = new Pipe()
    const write = lineWriter(pipe)
    write('one')
    pipe.emit('error', failure('EPIPE'))
    write('two')
    expect(pipe.written).toEqual(['one\n'])
  })

  it('sends a terminal no control character but tabs and line breaks, and a pipe the line as it is', () => {
    const line = 'a\u001b[2J\u0007\u009b1A\rb\tc\nd\r\ne'
    const terminal = new Pipe()
    terminal.isTTY = true
    lineWriter(terminal, printableText)(line)
    expect(terminal.written).toEqual(['a\ufffd[2J\ufffd\ufffd1A\ufffdb\tc\nd\r\ne\n'])
    const pipe = new Pipe()
    lineWriter(pipe, printableText)(line)
    expect(pipe.written).toEqual([line + '\n'])
  })

  it('throws any other error', () => {
    const pipe = new Pipe()
    lineWriter(pipe)
    expect(() => pipe.emit('error', failure('ENOSPC'))).toThrow('write ENOSPC')
  })

  it('a process whose stdout is closed early finishes with its own exit code and no stack trace', async () => {
    const source = readFileSync(fileURLToPath(new URL('../output.ts', import.meta.url)), 'utf8')
    const { code } = await transform(source, { loader: 'ts', format: 'esm' })
    const script = `${code}
const out = lineWriter(process.stdout)
for (let i = 0; i < 200; i++) { out('x'.repeat(1000)); await new Promise((r) => setTimeout(r, 1)) }
process.stderr.write('finished')
process.exitCode = 3`
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
    let err = ''
    child.stderr.on('data', (chunk) => (err += String(chunk)))
    child.stdout.once('data', () => child.stdout.destroy())
    const exit = await new Promise((done) => child.on('close', done))
    expect(err).toBe('finished')
    expect(exit).toBe(3)
  })
})
