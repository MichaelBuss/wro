import { describe, expect, it } from 'vitest'
import { createContentAccessors } from './content'
import { MapAdapter } from './content-store'

// A CMS-made entry: only the fields the CMS form writes. No width, height
// or color — those come from the image file at build time.
const cmsEntry = `---
image: new-photo.webp
alt: A new photo
date: '2024-05-01'
---
`

describe('gallery items', () => {
  it('adds width, height and color from the image file to an entry that has none', () => {
    const { getCollectionItems } = createContentAccessors(
      new MapAdapter({ 'gallery/new-photo.md': cmsEntry }),
      { 'new-photo.webp': { width: 2048, height: 1536, color: '#b8a8b8' } },
    )

    expect(getCollectionItems('gallery')).toMatchObject([
      {
        slug: 'new-photo',
        image: '/gallery/new-photo.webp',
        width: 2048,
        height: 1536,
        color: '#b8a8b8',
      },
    ])
  })

  it('adds the same facts to a single item', () => {
    const { getCollectionItem } = createContentAccessors(
      new MapAdapter({ 'gallery/new-photo.md': cmsEntry }),
      { 'new-photo.webp': { width: 100, height: 50, color: '#000000' } },
    )

    expect(getCollectionItem('gallery', 'new-photo')).toMatchObject({
      width: 100,
      height: 50,
      color: '#000000',
    })
  })

  it('fails with a clear message when the image file is missing', () => {
    const { getCollectionItems } = createContentAccessors(
      new MapAdapter({ 'gallery/new-photo.md': cmsEntry }),
      {},
    )

    expect(() => getCollectionItems('gallery')).toThrow(
      'Gallery image not found: content/gallery/new-photo.webp',
    )
  })
})
