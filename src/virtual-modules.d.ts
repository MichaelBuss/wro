declare module 'virtual:gallery-image-metadata' {
  import type { GalleryImageMetadata } from '~/content/registry'

  /** Width, height and dominant color per gallery image filename. */
  export const galleryImageMetadata: Readonly<
    Record<string, GalleryImageMetadata>
  >
}
