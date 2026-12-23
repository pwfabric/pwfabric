/**
 * A block's markup body (prose, an accordion's HTML item), drawn from a
 * string the block has already sanitised.
 *
 * HYDRATION. The static first paint is drawn at build, so a body that holds
 * `{{today()}}` was the build day there, and the hydrating render resolves it
 * again for the visitor. React never patches markup set with
 * `dangerouslySetInnerHTML` during hydration: the build's body stayed until
 * the content changed. Once mounted, the body is compared with the one this
 * render drew (both read by the same parser) and written when they differ.
 * What is written is the very string React was given: nothing new reaches
 * the page.
 */
import * as React from 'react'

const useMountLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

export type HtmlBodyProps = React.HTMLAttributes<HTMLDivElement> & {
  /** Sanitised markup. */
  readonly html: string
  readonly [data: `data-${string}`]: string | undefined
}

export function HtmlBody({ html, ...rest }: HtmlBodyProps): React.ReactElement {
  const ref = React.useRef<HTMLDivElement>(null)
  const drawn = React.useRef(html)
  drawn.current = html
  useMountLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const want = document.createElement('template')
    want.innerHTML = drawn.current
    if (el.innerHTML !== want.innerHTML) el.innerHTML = drawn.current
  }, [])
  return React.createElement('div', { ...rest, ref, dangerouslySetInnerHTML: { __html: html } })
}
