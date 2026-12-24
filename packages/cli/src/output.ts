/**
 * Writing lines to stdout and stderr when the reader may leave early.
 *
 * `pwf validate | head` closes the pipe after ten lines. Node reports the next
 * write as an `EPIPE` error event, which ends the process with a stack trace
 * unless somebody listens.
 */

/** The part of a `Writable` a line writer needs. */
export interface LineStream {
  write(chunk: string): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
}

/**
 * A function that writes one line to `stream`. Once the reader has closed the
 * pipe the rest is dropped and the command goes on: `pwf build | head` still
 * writes its whole folder, and its exit code still says how that went. Any
 * other error is thrown, as it is without a listener.
 */
export function lineWriter(stream: LineStream): (line: string) => void {
  let closed = false
  stream.on('error', (error) => {
    if ((error as NodeJS.ErrnoException).code !== 'EPIPE') throw error
    closed = true
  })
  return (line) => {
    if (!closed) stream.write(line + '\n')
  }
}
