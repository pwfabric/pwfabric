/**
 * The video: a media file or blob plays; a page address (YouTube, Vimeo, Stream,
 * Teams) is an "open" link; no address says missingLabel; other schemes give no link.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { VideoBlock, classifyVideoSource } from '../atoms/blocks/media/video/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

function mount(props: Record<string, unknown>, mode: 'live' | 'inert' = 'live'): HTMLElement {
  const Comp = VideoBlock as unknown as React.FC<Record<string, unknown>>
  return render(<Comp props={applied('video', props)} block={{ id: 'v', type: 'video', props, layout: {} }} context={{ interactionMode: mode }} />).container
}

describe('video: page links', () => {
  it('a media file and a blob: address play', () => {
    expect(mount({ src: 'https://cdn.example.com/a/tour.mp4?x=1' }).querySelector('video')!.getAttribute('src')).toBe('https://cdn.example.com/a/tour.mp4?x=1')
    cleanup()
    const c = mount({ src: 'blob:https://app.example.com/1234-abcd' })
    expect(c.querySelector('video')!.getAttribute('src')).toBe('blob:https://app.example.com/1234-abcd')
    expect(c.querySelector('a')).toBeNull()
    cleanup()
    expect(mount({ src: '/pwpack/media/tour.webm' }).querySelector('video')).not.toBeNull()
  })

  it.each([
    'https://www.youtube.com/watch?v=abc',
    'https://vimeo.com/12345',
    'https://web.microsoftstream.com/video/abc',
    'https://contoso.sharepoint.com/:v:/s/team/EabC',
    'https://teams.microsoft.com/l/meetup-join/xyz',
  ])('a page address %s is an open link in a new tab, not a player', (src) => {
    const c = mount({ src, openLabel: 'Open the video' })
    expect(c.querySelector('video')).toBeNull()
    const a = c.querySelector('a')!
    expect(a.getAttribute('href')).toBe(new URL(src).href)
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toBe('noopener noreferrer')
    expect(a.textContent).toContain('Open the video')
  })

  it('the link shows the address when openLabel is unset', () => {
    expect(mount({ src: 'https://vimeo.com/1' }).querySelector('a')!.textContent).toContain('https://vimeo.com/1')
  })

  it('missingLabel is said when src is empty; unset, nothing is drawn', () => {
    expect(mount({ src: '', missingLabel: 'No video yet' }).textContent).toContain('No video yet')
    cleanup()
    expect(mount({ src: '' }).innerHTML).toBe('')
  })

  it.each(['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x', 'file:///etc/passwd', '//evil.example/v'])(
    'src %s gives no link and no player',
    (src) => {
      const c = mount({ src, openLabel: 'Open' })
      expect(c.querySelector('a')).toBeNull()
      expect(c.querySelector('video')).toBeNull()
      expect(c.innerHTML.toLowerCase()).not.toContain('javascript:')
    },
  )

  it('classifyVideoSource', () => {
    expect(classifyVideoSource('').kind).toBe('none')
    expect(classifyVideoSource('javascript:alert(1)').kind).toBe('none')
    expect(classifyVideoSource('blob:x').kind).toBe('play')
    expect(classifyVideoSource('https://youtu.be/x').kind).toBe('page')
    expect(classifyVideoSource('http://example.com/a.MP4').kind).toBe('play')
  })
})
