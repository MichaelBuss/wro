import { marked } from 'marked'
import { galleryImageMetadata } from 'virtual:gallery-image-metadata'
import type { z } from 'zod'
import { collectionSchemas, pageSchemas } from '~/content/registry'
import type {
  CollectionItem,
  CollectionName,
  GalleryImageMetadata,
  GalleryItem,
  PageContent,
  PageKey,
} from '~/content/registry'
import { parseFrontMatter } from '~/lib/front-matter'
import { GlobAdapter } from './content-store'
import type { ContentStore } from './content-store'

// ---------------------------------------------------------------------------
// Core accessor factory — accepts any ContentStore (injectable for tests)
// ---------------------------------------------------------------------------

export function createContentAccessors(
  store: ContentStore,
  imageMetadata: Readonly<Record<string, GalleryImageMetadata>>,
) {
  function getPageContent(key: PageKey) {
    const raw = store.getRaw(`pages/${key}.md`)

    if (!raw) {
      throw new Error(`Content file not found: content/pages/${key}.md`)
    }

    const { data } = parseFrontMatter(raw)

    return pageSchemas[key].parse(data)
  }

  /**
   * Resolves a gallery photo's `image` frontmatter value (a bare filename,
   * e.g. "abu-dhabi-2.webp") to the URL it's actually served from. Gallery
   * images are co-located with their entry in content/gallery/ rather than
   * uploaded to the shared public/uploads/ folder, so — unlike every other
   * collection's frontmatter — this value isn't already a servable path on
   * its own.
   *
   * `public/gallery` is a symlink to `content/gallery` (see repo root), so
   * the same file is served directly as a static file in dev and in
   * production — no bundling or asset pipeline involved. (A Vite
   * `import.meta.glob` asset-URL approach was tried first, but only works
   * for assets reachable from client-bundled code; these are only ever read
   * server-side during prerendering, so nothing would copy them into the
   * client build output.)
   */
  function resolveGalleryImageUrl(filename: string): string {
    return `/gallery/${filename}`
  }

  /**
   * Looks up the build-time facts (size, dominant color) for a gallery
   * image. A missing entry means the .md points at a file that is not in
   * content/gallery/ — fail loudly rather than render a broken lightbox.
   */
  function getImageMetadata(filename: string): GalleryImageMetadata {
    if (!Object.hasOwn(imageMetadata, filename)) {
      throw new Error(
        `Gallery image not found: content/gallery/${filename} (no width/height/color could be read)`,
      )
    }

    return imageMetadata[filename]
  }

  function toGalleryItem(
    parsed: z.infer<typeof collectionSchemas.gallery>,
    slug: string,
  ): GalleryItem {
    return {
      ...parsed,
      ...getImageMetadata(parsed.image),
      image: resolveGalleryImageUrl(parsed.image),
      slug,
    }
  }

  function getGalleryItems(): Array<GalleryItem> {
    const slugs = store.listSlugs('gallery')

    return slugs.flatMap((slug) => {
      const raw = store.getRaw(`gallery/${slug}.md`)

      if (!raw) {
        return []
      }

      const { data } = parseFrontMatter(raw)
      const parsed = collectionSchemas.gallery.parse(data)

      return [toGalleryItem(parsed, slug)]
    })
  }

  function getGalleryItem(slug: string) {
    const raw = store.getRaw(`gallery/${slug}.md`)

    if (!raw) {
      return null
    }

    const { data, content } = parseFrontMatter(raw)
    const parsed = collectionSchemas.gallery.parse(data)

    return {
      ...toGalleryItem(parsed, slug),
      content: marked(content, { async: false }),
    }
  }

  function getCollectionItems(collection: CollectionName) {
    if (collection === 'gallery') {
      return getGalleryItems()
    }

    const slugs = store.listSlugs(collection)

    if (slugs.length === 0) {
      return []
    }

    const schema = collectionSchemas[collection]

    return slugs.flatMap((slug) => {
      const raw = store.getRaw(`${collection}/${slug}.md`)

      if (!raw) {
        return []
      }

      const { data } = parseFrontMatter(raw)
      const parsed = schema.parse(data)

      return [{ ...parsed, slug }]
    })
  }

  function getCollectionItem(collection: CollectionName, slug: string) {
    if (collection === 'gallery') {
      return getGalleryItem(slug)
    }

    const raw = store.getRaw(`${collection}/${slug}.md`)

    if (!raw) {
      return null
    }

    const { data, content } = parseFrontMatter(raw)
    const parsed = collectionSchemas[collection].parse(data)

    return {
      ...parsed,
      slug,
      content: marked(content, { async: false }),
    }
  }

  return { getPageContent, getCollectionItems, getCollectionItem }
}

// ---------------------------------------------------------------------------
// Production store — all Markdown under content/ inlined at build time.
// Runs identically in dev SSR and the production Node server without a
// runtime storage layer.
// ---------------------------------------------------------------------------

const prodStore = new GlobAdapter(
  import.meta.glob<string>('/content/**/*.md', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
)

const prodAccessors = createContentAccessors(prodStore, galleryImageMetadata)

// ---------------------------------------------------------------------------
// Module-level exports with overloads for narrowed return types.
// (tsgo cannot infer them through generic indexed access on pageSchemas.)
// ---------------------------------------------------------------------------

export function getPageContent(key: 'homepage'): PageContent<'homepage'>
export function getPageContent(key: 'event-info'): PageContent<'event-info'>
export function getPageContent(key: 'prizes'): PageContent<'prizes'>
export function getPageContent(key: 'cost'): PageContent<'cost'>
export function getPageContent(key: 'materials'): PageContent<'materials'>
export function getPageContent(key: 'rules'): PageContent<'rules'>
export function getPageContent(key: PageKey) {
  return prodAccessors.getPageContent(key)
}

export function getCollectionItems(
  collection: 'blog',
): Array<CollectionItem<'blog'>>
export function getCollectionItems(collection: 'gallery'): Array<GalleryItem>
export function getCollectionItems(
  collection: 'quotes',
): Array<CollectionItem<'quotes'>>
export function getCollectionItems(
  collection: 'practical-tips',
): Array<CollectionItem<'practical-tips'>>
export function getCollectionItems(collection: CollectionName) {
  return prodAccessors.getCollectionItems(collection)
}

export function getCollectionItem(
  collection: 'blog',
  slug: string,
): (CollectionItem<'blog'> & { content: string }) | null
export function getCollectionItem(
  collection: 'gallery',
  slug: string,
): (GalleryItem & { content: string }) | null
export function getCollectionItem(
  collection: 'quotes',
  slug: string,
): (CollectionItem<'quotes'> & { content: string }) | null
export function getCollectionItem(
  collection: 'practical-tips',
  slug: string,
): (CollectionItem<'practical-tips'> & { content: string }) | null
export function getCollectionItem(collection: CollectionName, slug: string) {
  return prodAccessors.getCollectionItem(collection, slug)
}
