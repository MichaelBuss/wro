import { validateGridConfig } from 'typed-grid-areas'
import { describe, expect, it } from 'vitest'
import { lightboxLayout } from './lightbox-layout'

describe('lightboxLayout', () => {
  it('has no typed-grid-areas warnings in any mode', () => {
    const warnings = validateGridConfig(lightboxLayout)

    expect(warnings).toEqual([])
  })
})
