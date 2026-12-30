import { createGridComponent } from '@typed-grid-areas/solid'
import { lightboxLayout } from './lightbox-layout'

/** The lightbox grid, with one slot component per area of `lightboxLayout`. */
export const LightboxGrid = createGridComponent(lightboxLayout)
