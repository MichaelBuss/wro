import { defineLayout } from 'typed-grid-areas'

/**
 * The lightbox's grid. All areas are required; an area a mode leaves out of
 * its template is hidden there (the info button shows only in `tiny`).
 *
 * - Base (the `large` and `compact-tall` modes): close button, photo, caption
 *   and pager stacked.
 * - `compactWide`: a chrome column beside the photo. Caption and pager sit at
 *   the bottom of the column; the two `1fr` spacer rows keep the caption
 *   centred between the close button and the pager.
 * - `tiny`: the photo takes the whole window, and the controls are layers on
 *   top of it.
 *
 * The size queries copy the `compact-wide` and `tiny` variants in
 * src/styles.css, which the slots still use for padding and colour. `tiny` is
 * written last, so it wins where both match. The grid fills the whole window
 * (the safe-area padding is on the grid, inside the size container), so its
 * size is the viewport size the media queries measure.
 *
 * The columns are drawn for window controls on the left. For controls on the
 * right, the lightbox sets `direction: rtl` on the grid, which mirrors the
 * columns and flips each `justify: start` to the right. typed-grid-areas has no
 * way to switch a layout on an attribute of <html>:
 * https://github.com/MichaelBuss/typed-grid-areas/issues/94
 */
export const lightboxLayout = defineLayout({
  areas: ['close', 'info', 'stage', 'caption', 'pager'],
  sizeQueries: {
    // `compact-wide` in src/styles.css also says `max-width: 500px` and
    // excludes `tiny`. At 3/2 or wider, 500px wide is at most 333px tall, so
    // the width term is implied; `tiny` wins by order.
    compactWide: '(max-height: 500px) and (min-aspect-ratio: 3/2)',
    tiny: '(max-height: 300px) or ((max-height: 420px) and (max-aspect-ratio: 3/2))',
  },
  layouts: [
    {
      template: 'close / stage / caption / pager',
      rows: 'auto minmax(0, 1fr) auto auto',
      columns: 'minmax(0, 1fr)',
      align: {
        close: { justify: 'start' },
        pager: { justify: 'center' },
      },
      sizeQueries: {
        compactWide: {
          template: `
              close   stage
              .       stage
              caption stage
              .       stage
              pager   stage`,
          rows: 'auto 1fr minmax(0, auto) 1fr auto',
          // About a quarter of the window, clamped (window-only, not `auto`),
          // so a photo's aspect ratio can never nudge the chrome sideways
          // between pages.
          columns: 'clamp(11rem, 24vw, 22rem) minmax(0, 1fr)',
          align: {
            close: { justify: 'start', align: 'start' },
            pager: { justify: 'start' },
          },
        },
        tiny: {
          template: `
              stage+close+info+caption
              stage+pager`,
          rows: 'minmax(0, 1fr) auto',
          columns: 'minmax(0, 1fr)',
          align: {
            close: { justify: 'start', align: 'start' },
            info: { justify: 'end', align: 'start' },
          },
        },
      },
    },
  ],
})
