import { Info } from 'lucide-solid'
import { lightboxButtonVariants } from './lightbox-close-button'

interface LightboxInfoButtonProps {
  expanded: boolean
  onClick: () => void
  class?: string
}

/** Shows and hides the caption in the `tiny` layout, where it is off by default. */
export function LightboxInfoButton(props: LightboxInfoButtonProps) {
  return (
    <button
      type="button"
      onClick={() => props.onClick()}
      aria-label={props.expanded ? 'Skjul billedtekst' : 'Vis billedtekst'}
      aria-expanded={props.expanded}
      class={lightboxButtonVariants({ class: props.class })}
    >
      <Info size={22} />
    </button>
  )
}
