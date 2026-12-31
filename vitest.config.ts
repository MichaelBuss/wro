import { defineConfig } from 'vitest/config'
import { galleryImageMetadataPlugin } from './scripts/gallery-image-metadata-plugin'

// Standalone Vitest config: deliberately omits the app's SSR/build plugins so
// the data-layer and pure-logic specs run in a fast Node environment.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // src/server/content.ts imports the build-time gallery image facts.
  plugins: [galleryImageMetadataPlugin()],
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts', 'sveltia-authenticator/**/*.spec.ts'],
  },
})
