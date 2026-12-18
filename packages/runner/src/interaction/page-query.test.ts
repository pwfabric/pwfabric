import { describe, expect, it } from 'vitest'
import { MAX_PAGE_QUERY, isPageQuery } from './page-query.js'

describe('isPageQuery', () => {
  it('takes key=value pairs joined by &', () => {
    for (const q of ['id=bpm', 'id=', 'a=1&b=2', 'q=price%20list', "x=a.b_c~d-e!$'()*+,;:@"]) expect(isPageQuery(q), q).toBe(true)
  })
  it('refuses what is not a pair list, too long, or could leave the query', () => {
    const bad: unknown[] = [undefined, 3, '', 'id', '=1', 'a=1&', '&a=1', 'a=1&&b=2', 'a==1', 'a=1#x', 'a=/b', 'a=1?b', 'a=b c', 'a=\u0000', 'a=\u007f', 'a=\n', 'a=ç', 'a=%', 'a=%zz', 'a=%E0%A4%A', `a=${'x'.repeat(MAX_PAGE_QUERY)}`]
    for (const q of bad) expect(isPageQuery(q), JSON.stringify(q)).toBe(false)
    expect(isPageQuery(`a=${'x'.repeat(MAX_PAGE_QUERY - 2)}`)).toBe(true)
  })
})
