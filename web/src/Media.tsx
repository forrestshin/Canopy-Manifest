import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { customerMediaLetter, mediaLabels, mediaNames } from '../../shared/src/media.js'
import type { JumpType, TrayPerson } from '../../shared/src/customers.js'
import type { MediaAttributes, MediaLetter } from '../../shared/src/media.js'
import { Menu } from './ui/index.js'

export function MediaGlyph({ letter }: { letter: MediaLetter }) {
  return <span className="media-badge" aria-hidden="true">{letter}</span>
}

export function useMediaTooltip(letter: MediaLetter) {
  const id = useId()
  const [position, setPosition] = useState<DOMRect | null>(null)
  const show = (event: { currentTarget: HTMLElement }) => {
    if (event.currentTarget.getAttribute('aria-expanded') !== 'true') setPosition(event.currentTarget.getBoundingClientRect())
  }
  const hide = () => setPosition(null)
  return {
    hide,
    trigger: { onPointerEnter: show, onPointerLeave: hide, onFocus: show, onBlur: hide,
      onKeyDown: (event: { key: string }) => { if (event.key === 'Escape') hide() } },
    tooltip: position && createPortal(<span role="tooltip" id={id} className="media-tooltip"
      style={{ left: Math.max(8, Math.min(position.left, window.innerWidth - 208)), top: position.bottom + 4 }}>
      {mediaLabels[letter]}
    </span>, document.body),
  }
}

export function MediaBadge({ type, media }: { type: JumpType | TrayPerson['blockType']; media?: MediaAttributes }) {
  const letter = customerMediaLetter(type, media)
  return letter ? <DisplayMediaBadge letter={letter} /> : null
}

function DisplayMediaBadge({ letter }: { letter: MediaLetter }) {
  const { trigger, tooltip } = useMediaTooltip(letter)
  return <span className="media-indicator" role="img" aria-label={`Media package: ${mediaNames[letter]}`} tabIndex={0} {...trigger}>
    <MediaGlyph letter={letter} />
    {tooltip}
  </span>
}

export function MediaKey() {
  return <Menu label="Media key" icon="info"><dl className="media-key">
    {Object.entries(mediaLabels).map(([letter, name]) => <div key={letter}><dt>{letter}</dt><dd>{name}</dd></div>)}
  </dl></Menu>
}
