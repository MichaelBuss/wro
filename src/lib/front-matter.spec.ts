import { describe, expect, it } from 'vitest'
import { parseFrontMatter, stringifyFrontMatter } from './front-matter'

describe('parseFrontMatter', () => {
  it('reads the data and the body of a file', () => {
    const result = parseFrontMatter('---\ntitle: Hello\nn: 3\n---\n\nBody\n')

    expect(result).toEqual({
      data: { title: 'Hello', n: 3 },
      content: '\nBody\n',
    })
  })

  it('returns empty data and the whole text when there is no front matter', () => {
    const result = parseFrontMatter('Just text\n')

    expect(result).toEqual({ data: {}, content: 'Just text\n' })
  })

  it('returns empty content when the file ends after the closing line', () => {
    const result = parseFrontMatter('---\na: 1\n---')

    expect(result).toEqual({ data: { a: 1 }, content: '' })
  })

  it('returns empty data for an empty front matter block', () => {
    const result = parseFrontMatter('---\n---\nx')

    expect(result).toEqual({ data: {}, content: 'x' })
  })

  it('reads Windows line endings', () => {
    const result = parseFrontMatter('---\r\na: 1\r\n---\r\nB\r\n')

    expect(result).toEqual({ data: { a: 1 }, content: 'B\r\n' })
  })

  it('keeps a bare date as a string', () => {
    const result = parseFrontMatter(
      '---\ndate: 2011-01-01T00:11:00.000Z\n---\n',
    )

    expect(result.data).toEqual({ date: '2011-01-01T00:11:00.000Z' })
  })

  it('keeps a quoted date as a string', () => {
    const result = parseFrontMatter("---\ndate: '2018-11-18'\n---\n")

    expect(result.data).toEqual({ date: '2018-11-18' })
  })

  it('does not treat a --- line in the body as the end of the data', () => {
    const result = parseFrontMatter('---\na: 1\n---\nx\n---\ny\n')

    expect(result).toEqual({ data: { a: 1 }, content: 'x\n---\ny\n' })
  })
})

describe('stringifyFrontMatter', () => {
  it('writes data between two --- lines with the body after', () => {
    const text = stringifyFrontMatter('Body\n', { a: 1 })

    expect(text).toBe('---\na: 1\n---\nBody\n')
  })

  it('writes only the front matter when the body is empty', () => {
    const text = stringifyFrontMatter('', { a: 1 })

    expect(text).toBe('---\na: 1\n---\n')
  })

  it('keeps the key order', () => {
    const text = stringifyFrontMatter('', { z: 1, a: 2 })

    expect(text).toBe('---\nz: 1\na: 2\n---\n')
  })

  it('uses single quotes where quoting is needed', () => {
    const text = stringifyFrontMatter('', {
      color: '#b8a8b8',
      date: '2018-11-18',
    })

    expect(text).toBe("---\ncolor: '#b8a8b8'\ndate: '2018-11-18'\n---\n")
  })

  it('folds a long text as a block, like the old files', () => {
    const alt =
      'De to danske deltagere Mourits og Christoffer forbereder banen og robotten inden en kørsel'

    const text = stringifyFrontMatter('', { alt })

    expect(text).toBe(
      '---\nalt: >-\n  De to danske deltagere Mourits og Christoffer forbereder banen og robotten\n  inden en kørsel\n---\n',
    )
  })

  it('writes a file that parses back to the same data', () => {
    const data = { image: 'a.webp', width: 10, favorite: true, alt: '' }

    const result = parseFrontMatter(stringifyFrontMatter('Hi\n', data))

    expect(result).toEqual({ data, content: 'Hi\n' })
  })
})
