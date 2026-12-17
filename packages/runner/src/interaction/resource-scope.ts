/** Lifecycle utility: reverse-order, idempotent cleanup, even when a disposer throws. */
export class ResourceScope {
  private closed = false
  private readonly entries = new Set<() => void>()
  readonly abort = new AbortController()
  add(dispose: () => void): () => void {
    if (this.closed) { dispose(); return () => {} }
    this.entries.add(dispose)
    return () => { if (this.entries.delete(dispose)) dispose() }
  }
  close(): readonly unknown[] {
    if (this.closed) return []
    this.closed = true
    this.abort.abort()
    const failures: unknown[] = []
    for (const dispose of [...this.entries].reverse()) {
      this.entries.delete(dispose)
      try { dispose() } catch (error) { failures.push(error) }
    }
    return failures
  }
}
