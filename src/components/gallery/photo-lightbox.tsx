import { useNavigate, useRouter } from '@tanstack/solid-router'
import { For, createSignal, onCleanup, onMount } from 'solid-js'
import type { GalleryItem } from '~/components/ui'
import { cx } from '~/cva.config'
import { getPhotoLinkTarget } from '~/lib/gallery'
import type { LightboxAlbum } from '~/lib/gallery'
import { COMPACT_WIDE_QUERY } from '~/lib/media-queries'
import { useLayoutFlip } from '~/lib/use-layout-flip'
import { useSwipeNavigation } from '~/lib/use-swipe-navigation'
import { prefersReducedMotion } from '~/lib/view-transitions'
import { LightboxCaption } from './lightbox-caption'
import { LightboxCloseButton } from './lightbox-close-button'
import { LightboxInfoButton } from './lightbox-info-button'
import { LightboxPagination } from './lightbox-pagination'
import { LightboxPhotoPane } from './lightbox-photo-pane'

interface PhotoLightboxProps {
  // Which album prev/next/close page within — a single year or the
  // cross-year favourites collection. The caption breadcrumb below still
  // points at the photo's *own* year/event (via `item.yearKey`), regardless.
  album: LightboxAlbum
  item: GalleryItem
  eventSlug: string
  eventLabel: string
  eventLocation: string | undefined
  prevSlug: string | undefined
  nextSlug: string | undefined
  prevItem: GalleryItem | undefined
  nextItem: GalleryItem | undefined
  index: number
  total: number
  // Wrap from the last photo to the first and back. Defaults to `true`. When
  // `false`, the ends have no neighbour: the pager button hides and swipes
  // there rubber-band instead of paging.
  loop?: boolean
}

// Breathing room between slides while swiping, so the incoming neighbour
// doesn't look glued to the edge of the one being dragged away. Baked into
// the track's `translateX` math below alongside its own `gap`.
const SWIPE_TRACK_GAP_PX = 16

// `tiny` controls lie on the photo, so with a mouse they only show on hover or
// keyboard focus. Touch screens can't hover, so there they stay visible.
const TINY_OVERLAY_CONTROL =
  'tiny:transition-opacity tiny:[@media(hover:hover)]:opacity-0 tiny:group-hover/lightbox:opacity-100 tiny:focus-visible:opacity-100 tiny:focus-within:opacity-100 motion-reduce:transition-none'

// Safari doesn't have requestIdleCallback — a short timeout is a fine
// stand-in, since this is just "don't compete with the current photo's own
// fetch," not a hard scheduling requirement.
function onIdle(callback: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(callback)
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(callback, 200)
  return () => window.clearTimeout(id)
}

/**
 * Full-viewport lightbox rendered at `/gallery/$year/$slug`. Deliberately
 * *not* built on Kobalte's `Dialog` — its trigger-and-content-on-one-page
 * model would fight the View Transition for the same open/close animation,
 * since here the "trigger" is a link on a different route and the morph is
 * owned entirely by the browser's View Transition API. Instead this is a
 * plain `role="dialog"` with manual focus-on-mount, keyboard nav, and a
 * scroll lock — all cleaned up on unmount.
 */
export function PhotoLightbox(props: PhotoLightboxProps) {
  let dialogRef: HTMLDivElement | undefined
  let closeRef: HTMLButtonElement | undefined
  let stageRef: HTMLDivElement | undefined
  let chromeRef: HTMLDivElement | undefined
  const navigate = useNavigate()
  // Only has a visible effect in the `tiny` layout.
  const [showInfo, setShowInfo] = createSignal(false)
  const router = useRouter()

  // The route always supplies wrapped neighbours; `loop={false}` masks the
  // ones that would wrap, using the photo's position in the album.
  const loops = () => props.loop ?? true
  const prevSlug = () =>
    loops() || props.index > 1 ? props.prevSlug : undefined
  const nextSlug = () =>
    loops() || props.index < props.total ? props.nextSlug : undefined
  const prevItem = () =>
    loops() || props.index > 1 ? props.prevItem : undefined
  const nextItem = () =>
    loops() || props.index < props.total ? props.nextItem : undefined

  // Prefer returning the user to wherever they actually opened the lightbox
  // from (front page, year grid, ...) rather than a hardcoded destination.
  // Paging with prev/next below replaces history entries instead of pushing,
  // so this still lands on that original page after browsing several photos.
  // Falls back to the year album for direct links with no history to unwind.
  const close = () => {
    if (router.history.canGoBack()) {
      router.history.back()
      return
    }
    if (props.album.kind === 'favorites') {
      void navigate({ to: '/gallery/favorites' })
      return
    }
    void navigate({ to: '/gallery/$year', params: { year: props.album.year } })
  }

  // Every page turn — swipe, arrow key, or button — slides the photo track to
  // the neighbouring pane and only *then* navigates, with no view transition
  // layered on top: the slide already *is* the transition, and the browser's
  // slide+fade swoosh on top would double up (and jump, nudging its own 8%
  // from wherever the track already glided to). `commitPrev`/`commitNext`
  // drive that glide for the non-drag entry points below.
  const navigateToSlug = (slug: string) => {
    void navigate({
      ...getPhotoLinkTarget(props.album, slug),
      viewTransition: false,
      replace: true,
    })
  }

  const swipe = useSwipeNavigation({
    currentKey: () => props.item.slug,
    canGoPrev: () => prevSlug() !== undefined,
    canGoNext: () => nextSlug() !== undefined,
    onCommitPrev: () => {
      const slug = prevSlug()
      if (slug !== undefined) navigateToSlug(slug)
    },
    onCommitNext: () => {
      const slug = nextSlug()
      if (slug !== undefined) navigateToSlug(slug)
    },
  })

  // Neighbours start as just their colour placeholder (no network request)
  // and only fetch the real photo once this flips true — either once the
  // browser's idle, well after the current photo's own fetch has had a
  // head start, or immediately if the visitor starts swiping before that
  // idle callback ever fires.
  const [loadNeighbors, setLoadNeighbors] = createSignal(false)

  // The route hands over fresh item objects on every page turn. Reusing one
  // object per slug lets `<For>` move each pane's DOM along with its photo
  // (prev -> current -> next) instead of re-pointing a fixed pane's `<img>`
  // at a new `src`, which Safari can repaint as a blank flash.
  const itemBySlug = new Map<string, GalleryItem>()
  const stable = (item: GalleryItem | undefined) => {
    if (item === undefined) return undefined
    const known = itemBySlug.get(item.slug)
    if (known !== undefined) return known
    itemBySlug.set(item.slug, item)
    return item
  }
  const panes = () => [
    stable(prevItem()),
    stable(props.item),
    stable(nextItem()),
  ]

  const handlePointerDown = (event: PointerEvent) => {
    setLoadNeighbors(true)
    swipe.onPointerDown(event)
  }

  // Buttons and arrow keys funnel through the swipe's own commit so they
  // share its slide. Neighbours are fetched first (a drag does this on
  // pointer-down) so the pane we glide to shows its photo, not a placeholder;
  // reduced-motion skips the glide and just navigates. At an end of a
  // non-looping album the swipe nudges instead (nothing to navigate to).
  const pagePrev = () => {
    if (prefersReducedMotion()) {
      const slug = prevSlug()
      if (slug !== undefined) navigateToSlug(slug)
      return
    }
    setLoadNeighbors(true)
    swipe.commitPrev()
  }
  const pageNext = () => {
    if (prefersReducedMotion()) {
      const slug = nextSlug()
      if (slug !== undefined) navigateToSlug(slug)
      return
    }
    setLoadNeighbors(true)
    swipe.commitNext()
  }

  // Glide the close button, photo stage and chrome column to their new places
  // when the window crosses into or out of compact-wide (e.g. a phone being
  // rotated). The layout itself stays pure CSS.
  useLayoutFlip({
    root: () => dialogRef,
    query: COMPACT_WIDE_QUERY,
    targets: () => [
      { el: closeRef, mode: 'move' },
      { el: stageRef, mode: 'resize' },
      { el: chromeRef, mode: 'fade' },
    ],
  })

  onMount(() => {
    dialogRef?.focus()
    document.body.classList.add('overflow-hidden')

    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
      if (event.key === 'ArrowLeft') pagePrev()
      if (event.key === 'ArrowRight') pageNext()
    }
    window.addEventListener('keydown', handleKeydown)
    const cancelIdle = onIdle(() => setLoadNeighbors(true))

    onCleanup(() => {
      document.body.classList.remove('overflow-hidden')
      window.removeEventListener('keydown', handleKeydown)
      cancelIdle()
    })
  })

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={props.item.caption ?? props.item.alt}
      tabIndex={-1}
      class={cx(
        'group/lightbox fixed inset-0 z-50 bg-black/95 pt-safe pr-safe pb-safe pl-safe outline-none',
        // Fully opaque on the space-tight phone layouts (the page bleeding
        // through the chrome gutter looked messy there); the roomier large
        // layout keeps its slightly-translucent scrim.
        'compact-wide:bg-black compact-tall:bg-black tiny:bg-black',
      )}
    >
      <div
        class={cx(
          'grid h-full w-full grid-rows-[auto_1fr_auto]',
          // tiny: one cell, with everything stacked on the photo.
          'tiny:grid-cols-[minmax(0,1fr)] tiny:grid-rows-[minmax(0,1fr)]',
          // compact-wide: the content (photo + column) is never wider than 2.6x
          // the window height and is centred; the scrim above stays full width.
          // The 42rem floor keeps very short windows from squeezing the photo.
          'compact-wide:mx-auto compact-wide:max-w-[max(42rem,calc(100dvh*2.6))]',
          // compact-wide: a chrome column on the window-control side (macOS
          // left / Windows right, chosen by the <html data-controls> attribute)
          // + the image on the other. About a quarter of the window, clamped
          // (window-only, not `auto`) so a photo's aspect ratio can never nudge
          // the chrome sideways between pages.
          'compact-wide:grid-rows-[auto_minmax(0,1fr)]',
          'controls-left:compact-wide:grid-cols-[clamp(11rem,24vw,22rem)_1fr]',
          'controls-right:compact-wide:grid-cols-[1fr_clamp(11rem,24vw,22rem)]',
        )}
      >
        {/* Its own top row in the large/compact-tall shapes; in compact-wide it
          moves to the top corner of the chrome column (the window-control
          side). Single instance throughout — only its grid placement and
          alignment change per mode. */}
        <LightboxCloseButton
          ref={(el) => {
            closeRef = el
          }}
          onClick={close}
          variant="floating"
          class={cx(
            'tiny:m-1.5 tiny:self-start',
            TINY_OVERLAY_CONTROL,
            'row-start-1 col-start-1 z-20 m-4 compact-tall:m-2 compact-wide:m-[min(1rem,3dvh)] compact-wide:self-start',
            'controls-left:justify-self-start controls-right:justify-self-end',
            'controls-right:compact-wide:col-start-2',
          )}
        />

        <LightboxInfoButton
          expanded={showInfo()}
          onClick={() => setShowInfo((shown) => !shown)}
          class={cx(
            'z-20 m-1.5 hidden self-start tiny:col-start-1 tiny:row-start-1 tiny:block',
            'controls-left:justify-self-end controls-right:justify-self-start',
            TINY_OVERLAY_CONTROL,
          )}
        />

        {/* The image always owns its own grid cell — never shares one with the
          chrome — so there's no overlap to manage in any mode. In compact-wide
          it fills the non-chrome column across both rows. The viewport-edge
          gutter has to live on this wrapper rather than the panes themselves —
          padding and `rounded-lg` on the same box would clip the rounding at
          the padded (outer) edge, leaving each photo's own corners square.
          The outer element keeps the padding and the pointer handlers (so the
          padded area still takes a swipe); the inner one clips the prev/next
          panes riding just outside it, at the padding edge. */}
        <div
          ref={stageRef}
          class={cx(
            'col-start-1 row-start-2 flex min-h-0 min-w-0 touch-none items-center justify-center px-4 select-none compact-tall:px-2',
            'tiny:row-start-1 tiny:p-1',
            'compact-wide:row-start-1 compact-wide:row-span-2 compact-wide:p-2',
            'controls-left:compact-wide:col-start-2',
            'controls-right:compact-wide:col-start-1',
          )}
          onPointerDown={handlePointerDown}
          onPointerMove={swipe.onPointerMove}
          onPointerUp={swipe.onPointerUp}
          onPointerCancel={swipe.onPointerUp}
        >
          <div
            ref={swipe.setContainer}
            class="h-full min-h-0 w-full min-w-0 overflow-hidden"
          >
            {/* A 3-wide track — prev/current/next side by side — shifted so the
            current pane sits centred by default (`-100%` of its own width,
            i.e. one pane, *minus* the gap that sits before it — `gap` only
            adds space *between* flex children, not before the first one),
            with the live drag offset added on top. Dragging is just moving
            this one element; each pane itself is static. */}
            <div
              class="flex h-full w-full flex-none"
              style={{
                gap: `${SWIPE_TRACK_GAP_PX}px`,
                transform: `translateX(calc(-100% - ${SWIPE_TRACK_GAP_PX}px + ${swipe.offset()}px))`,
                transition:
                  swipe.isDragging() || swipe.snapping()
                    ? 'none'
                    : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
              onTransitionEnd={swipe.onTransitionEnd}
            >
              <For each={panes()}>
                {(item, index) => (
                  <LightboxPhotoPane
                    item={item}
                    eager={index() === 1}
                    load={loadNeighbors}
                    viewTransitionName={
                      index() === 1 && item !== undefined
                        ? `photo-${item.slug}`
                        : undefined
                    }
                  />
                )}
              </For>
            </div>
          </div>
        </div>

        {/* Pagination + caption, always rendered together in the dedicated
          chrome row (large/compact-tall) or chrome column (compact-wide) —
          never an overlay on the image. In compact-wide this becomes a
          full-height [1fr auto auto] grid: caption + pager are grounded to
          the bottom of the column (like a native photo viewer's metadata)
          and edge-aligned to the window-control side. The pager is the last
          row, so its bottom edge is pinned to the column bottom and never
          moves across prev/next; a longer caption grows upward into the 1fr
          spacer above it. */}
        <div
          ref={chromeRef}
          class={cx(
            'lightbox-caption row-start-3 col-start-1 grid justify-items-center gap-2 px-6 py-6 text-center text-white/90',
            'compact-tall:gap-1 compact-tall:px-4 compact-tall:py-3',
            'compact-wide:row-start-2 compact-wide:h-full compact-wide:min-h-0 compact-wide:grid-rows-[1fr_minmax(0,auto)_1fr_auto] compact-wide:gap-0 compact-wide:px-5 compact-wide:py-[min(1.5rem,3dvh)]',
            'controls-left:compact-wide:col-start-1 controls-left:compact-wide:justify-items-start controls-left:compact-wide:text-left',
            'controls-right:compact-wide:col-start-2 controls-right:compact-wide:justify-items-end controls-right:compact-wide:text-right',
            // tiny: a layer over the photo holding the pager, and the caption
            // once asked for. It lets swipes through while the caption is off.
            'tiny:z-10 tiny:row-start-1 tiny:h-full tiny:min-h-0 tiny:grid-rows-[minmax(0,1fr)_auto] tiny:gap-1 tiny:px-2 tiny:py-1.5',
            showInfo() ? 'tiny:bg-black/85' : 'tiny:pointer-events-none',
          )}
        >
          {/* Caption/location floats in the middle band between the close button
            (top of the column) and the pager (pinned to the bottom); the two
            1fr spacers keep it centred regardless of caption length. When the
            window is too short for it, it scrolls and the pager stays put. */}
          <div
            class={cx(
              'grid justify-items-center gap-1 compact-wide:row-start-2 compact-wide:min-h-0 compact-wide:overflow-y-auto compact-wide:[scrollbar-width:thin] compact-wide:[scrollbar-color:rgb(255_255_255/0.3)_transparent]',
              'controls-left:compact-wide:justify-items-start',
              'controls-right:compact-wide:justify-items-end',
              // Side padding keeps the text clear of the corner buttons.
              'tiny:row-start-1 tiny:min-h-0 tiny:w-full tiny:overflow-y-auto tiny:px-12 tiny:[align-content:safe_center]',
              !showInfo() && 'tiny:hidden',
            )}
          >
            <LightboxCaption
              year={props.item.yearKey}
              eventSlug={props.eventSlug}
              eventLabel={props.eventLabel}
              caption={props.item.caption}
              location={props.eventLocation}
            />
          </div>

          <div
            class={cx(
              'compact-wide:row-start-4 tiny:pointer-events-auto tiny:row-start-2 tiny:rounded-full tiny:bg-black/60 tiny:px-1',
              TINY_OVERLAY_CONTROL,
            )}
          >
            <LightboxPagination
              album={props.album}
              prevSlug={prevSlug()}
              nextSlug={nextSlug()}
              index={props.index}
              total={props.total}
              onPrev={pagePrev}
              onNext={pageNext}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
