/**
 * Vite plugin: gallery image facts, computed at build time.
 *
 * Exposes `virtual:gallery-image-metadata`, a map from each file in
 * content/gallery/ to its width, height and dominant color, read with sharp.
 * Editors never write these values, so a photo added in the CMS needs no
 * extra step. src/server/content.ts merges them into each gallery item.
 */

import { readdirSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { readImageMetadata } from './image-metadata'

const MODULE_ID = 'virtual:gallery-image-metadata'
const RESOLVED_ID = `\0${MODULE_ID}`

export function galleryImageMetadataPlugin(): Plugin {
  const galleryDir = resolve(process.cwd(), 'content/gallery')

  return {
    name: 'gallery-image-metadata',

    resolveId(id) {
      return id === MODULE_ID ? RESOLVED_ID : undefined
    },

    async load(id) {
      if (id !== RESOLVED_ID) return undefined

      this.addWatchFile(galleryDir)

      const files = readdirSync(galleryDir).filter(
        (file) => extname(file).toLowerCase() === '.webp',
      )
      const entries = await Promise.all(
        files.map(
          async (file) =>
            [file, await readImageMetadata(join(galleryDir, file))] as const,
        ),
      )

      return `export const galleryImageMetadata = ${JSON.stringify(
        Object.fromEntries(entries),
      )}`
    },

    configureServer(server) {
      // A photo added or replaced while `vite dev` runs: rebuild the map.
      const refresh = (file: string) => {
        if (!file.startsWith(galleryDir) || file.endsWith('.md')) return
        const module = server.moduleGraph.getModuleById(RESOLVED_ID)
        if (module) server.moduleGraph.invalidateModule(module)
      }
      server.watcher.on('add', refresh)
      server.watcher.on('change', refresh)
    },
  }
}
