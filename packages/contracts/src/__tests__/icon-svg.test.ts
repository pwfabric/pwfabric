import { describe, expect, it } from 'vitest'
import { sanitizeEnvelopeIcons, sanitizeIconSvg } from '../fabric/icon-svg.js'

describe('sanitizeEnvelopeIcons', () => {
  it('gives back what the build wrote, as it is', () => {
    const files = [
      '<svg viewBox="0 0 24 24"><path d="M3 10a2 2 0 0 1 .7-1.5"/><circle cx="7.5" cy="15.5" r="5.5"/></svg>',
      '<svg fill="red" stroke="none" fill-rule="evenodd"><g transform="translate(1, 2) rotate(45)"><rect x="1" y="1" width="50%" height="4px"/></g></svg>',
      '<svg><polyline points="1,2  3,4" stroke-dasharray="4 2" opacity=".5"/></svg>',
    ]
    const icons = Object.fromEntries(files.map((f, i) => [`i${i}`, sanitizeIconSvg(f).paths]))
    expect(Object.values(icons).every((p) => p.length > 0)).toBe(true)
    expect(sanitizeEnvelopeIcons(icons)).toEqual(icons)
  })
  it('keeps drawing elements only, and leaves out an icon that is none', () => {
    expect(
      sanitizeEnvelopeIcons({
        kept: ['<path d="M0 0h1" onclick="x()"/>', '<script>x()</script>'],
        closes: ['</svg><img src="x" onerror="x()">'],
        joined: ['<path d="M0 0', 'h1"/><img src="x"/>'],
        link: ['<use href="#x"/>'],
        text: 'M0 0',
        mixed: ['<path d="M0 0h1"/>', 3],
      })
    ).toEqual({ kept: ['<path d="M0 0h1"/>'], joined: ['<path d="M0 0h1"/>'] })
    for (const none of [null, 'x', 3, ['<path d="M0 0h1"/>']]) expect(sanitizeEnvelopeIcons(none)).toEqual({})
  })
})
