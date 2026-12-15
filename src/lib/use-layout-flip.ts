import { onCleanup, onMount } from 'solid-js'
import { prefersReducedMotion } from '~/lib/view-transitions'

export interface FlipTarget {
  el: HTMLElement | undefined
  // `move`: glide to the new position. `resize`: glide and scale from the old
  // box to the new one. `fade`: glide and fade in (for content that changes
  // shape too much to scale without squashing, like text).
  mode: 'move' | 'resize' | 'fade'
}

interface UseLayoutFlipOptions {
  // Observed for size changes, so the "before" rects are always fresh.
  root: () => HTMLElement | undefined
  query: string
  targets: () => Array<FlipTarget>
}

const DURATION_MS = 250
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

/**
 * FLIP (First, Last, Invert, Play) for layouts that a media query flips in
 * CSS. A view transition can't do this: the media query has already changed
 * the layout before any JS runs, so there is no "old" state left to snapshot.
 * Instead the targets' rects are cached after every layout; when the query
 * flips, the cache is the old layout and a fresh read is the new one.
 */
export function useLayoutFlip(options: UseLayoutFlipOptions) {
  onMount(() => {
    const root = options.root()
    if (root === undefined) return

    const read = () =>
      options.targets().map((target) => target.el?.getBoundingClientRect())
    let before = read()

    // Runs after layout each frame, i.e. after the query's change event of
    // the same frame — so at the crossing, `before` is still the old layout.
    const observer = new ResizeObserver(() => {
      before = read()
    })
    observer.observe(root)

    const mql = window.matchMedia(options.query)
    const handleChange = () => {
      const targets = options.targets()
      const after = read()
      if (!prefersReducedMotion()) {
        targets.forEach((target, i) => {
          const from = before[i]
          const to = after[i]
          if (target.el === undefined || from === undefined || to === undefined)
            return
          const translate = `${from.left - to.left}px ${from.top - to.top}px`
          target.el.animate(
            [
              {
                translate,
                transformOrigin: '0 0',
                ...(target.mode === 'resize' && {
                  scale: `${from.width / to.width} ${from.height / to.height}`,
                }),
                ...(target.mode === 'fade' && { opacity: 0 }),
              },
              { translate: '0 0', scale: '1 1', opacity: 1 },
            ],
            { duration: DURATION_MS, easing: EASING },
          )
        })
      }
      before = after
    }
    mql.addEventListener('change', handleChange)

    onCleanup(() => {
      mql.removeEventListener('change', handleChange)
      observer.disconnect()
    })
  })
}
