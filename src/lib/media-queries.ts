/**
 * The `compact-wide` breakpoint as a plain media query, for JS that needs to
 * react when the layout flips. Keep in sync with
 * `@custom-variant compact-wide` in src/styles.css.
 */
export const COMPACT_WIDE_QUERY =
  '((max-width: 500px) or (max-height: 500px)) and (min-aspect-ratio: 3/2)'
