import { createGridComponent } from '@typed-grid-areas/solid'
import { defineLayout } from 'typed-grid-areas'

/**
 * The lightbox's three regions: stacked by default, and a chrome column beside
 * the photo in compact-wide (short and landscape).
 *
 * The columns are drawn for controls on the left. For controls on the right the
 * lightbox flips the grid's `direction`, which mirrors them.
 */
export const LightboxGrid = createGridComponent(
  defineLayout({
    areas: ['close', 'stage', 'chrome'],
    sizeQueries: {
      // Same rule as `@custom-variant compact-wide` in src/styles.css; its
      // width clause is implied (500px wide at 3:2 is at most 333px tall).
      compactWide: '(max-height: 500px) and (min-aspect-ratio: 3/2)',
    },
    layouts: [
      {
        template: 'close / stage / chrome',
        rows: 'auto minmax(0, 1fr) auto',
        columns: 'minmax(0, 1fr)',
        sizeQueries: {
          compactWide: {
            template: 'close stage / chrome stage',
            rows: 'auto minmax(0, 1fr)',
            columns: 'clamp(11rem, 24vw, 22rem) minmax(0, 1fr)',
          },
        },
      },
    ],
  }),
)
