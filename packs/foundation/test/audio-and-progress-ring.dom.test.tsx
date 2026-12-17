/**
 * media.audio: the native player, named by the app, never handed a refused
 * address, drawing no word of its own. data.progress shape "ring" (was
 * feedback.radial-progress): the same value, name and label as the bar.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { AudioBlock, playableAudioSource } from '../atoms/blocks/media/audio/component.js'
import { ProgressBlock } from '../atoms/blocks/data/progress/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

type AnyBlock = React.FC<Record<string, unknown>>

function audio(props: Record<string, unknown>, mode: 'live' | 'inert' = 'live'): HTMLElement {
  const Comp = AudioBlock as unknown as AnyBlock
  const { container } = render(<Comp props={applied('audio', props)} block={{ id: 'a', type: 'audio', props, layout: {} }} context={{ interactionMode: mode }} />)
  return container
}

describe('audio', () => {
  it('plays an own path with controls, loads only metadata and is named by label', () => {
    const el = audio({ src: 'media/episode-12.mp3', label: 'Episode 12: the harbour' }).querySelector('audio')!
    expect(el.getAttribute('src')).toBe('media/episode-12.mp3')
    expect(el.controls).toBe(true)
    expect(el.getAttribute('preload')).toBe('metadata')
    expect(el.getAttribute('aria-label')).toBe('Episode 12: the harbour')
    expect(el.autoplay).toBe(false)
  })

  it('preload none and auto pass through; anything else is metadata', () => {
    expect(audio({ src: 'a.mp3', preload: 'none' }).querySelector('audio')!.getAttribute('preload')).toBe('none')
    cleanup()
    expect(audio({ src: 'a.mp3', preload: 'auto' }).querySelector('audio')!.getAttribute('preload')).toBe('auto')
    cleanup()
    expect(audio({ src: 'a.mp3', preload: 'eager' }).querySelector('audio')!.getAttribute('preload')).toBe('metadata')
  })

  it('autoplay implies muted, and never plays in the editor', () => {
    const live = audio({ src: 'a.mp3', autoplay: true }).querySelector('audio')!
    expect(live.autoplay).toBe(true)
    expect(live.muted).toBe(true)
    cleanup()
    expect(audio({ src: 'a.mp3', autoplay: true }, 'inert').querySelector('audio')!.autoplay).toBe(false)
  })

  it('never hands a refused scheme to the element', () => {
    expect(playableAudioSource('javascript:alert(1)')).toBeUndefined()
    expect(playableAudioSource('data:audio/mp3;base64,AAAA')).toBeUndefined()
    expect(playableAudioSource('//evil.example/a.mp3')).toBeUndefined()
    expect(playableAudioSource('https://cdn.example.com/a.mp3')).toBe('https://cdn.example.com/a.mp3')
    expect(playableAudioSource('blob:https://app.example/1')).toBe('blob:https://app.example/1')
    expect(audio({ src: 'javascript:alert(1)' }).querySelector('audio')).toBeNull()
  })

  it('draws no word of its own: empty src draws nothing unless the app says what to say', () => {
    expect(audio({ src: '' }).textContent).toBe('')
    expect(audio({ src: '' }).querySelector('[data-block-type="audio"]')).toBeNull()
    cleanup()
    const c = audio({ src: '', missingLabel: 'No recording yet' })
    expect(c.textContent).toBe('No recording yet')
    expect(c.querySelector('audio')).toBeNull()
  })

  it('draws the caption the app gives under the player', () => {
    const c = audio({ src: 'a.mp3', caption: 'Recorded at the harbour, 2026' })
    expect(c.querySelector('p')!.textContent).toBe('Recorded at the harbour, 2026')
  })
})

function progress(props: Record<string, unknown>): HTMLElement {
  const Comp = ProgressBlock as unknown as AnyBlock
  const { container } = render(<Comp props={applied('progress', props)} block={{ id: 'p', type: 'progress', props, layout: {} }} context={{ interactionMode: 'live' }} />)
  return container
}

describe('progress shape ring', () => {
  it('is a bar by default', () => {
    const c = progress({ value: 40, label: 'Upload' })
    expect(c.querySelector('svg')).toBeNull()
    expect(c.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('40')
  })

  it('draws a ring of its size that fills to the value, named like the bar', () => {
    const c = progress({ value: 25, shape: 'ring', size: 'lg', label: 'Profile complete' })
    const bar = c.querySelector('[role="progressbar"]') as HTMLElement
    expect(bar.getAttribute('data-shape')).toBe('ring')
    expect(bar.getAttribute('aria-label')).toBe('Profile complete')
    expect(bar.getAttribute('aria-valuenow')).toBe('25')
    expect(bar.getAttribute('aria-valuetext')).toBe('25%')
    expect(bar.style.width).toBe('96px')
    const arcs = c.querySelectorAll('circle')
    expect(arcs).toHaveLength(2)
    const r = Number(arcs[1]!.getAttribute('r'))
    const circ = 2 * Math.PI * r
    expect(Number(arcs[1]!.getAttribute('stroke-dashoffset'))).toBeCloseTo(circ * 0.75, 3)
  })

  it('respects max and the label format, and shows the label in its centre only when asked', () => {
    const c = progress({ value: 3, max: 4, shape: 'ring', labelFormat: 'value', showLabel: true, label: 'Steps' })
    expect(c.querySelector('[role="progressbar"]')!.getAttribute('aria-valuetext')).toBe('3/4')
    expect(c.querySelector('span')!.textContent).toBe('3/4')
    cleanup()
    expect(progress({ value: 3, shape: 'ring' }).querySelector('span')).toBeNull()
  })

  it('thickness is the stroke width, kept inside the ring', () => {
    const c = progress({ value: 50, shape: 'ring', size: 'sm', thickness: 40 })
    expect(Number(c.querySelectorAll('circle')[0]!.getAttribute('stroke-width'))).toBe(12)
  })
})
