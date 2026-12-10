import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { mediaLabels, mediaLetter } from '../../shared/src/media.js'
import type { MediaAttributes } from '../../shared/src/media.js'
import { Menu } from './ui/index.js'

export function MediaBadge({ media }: { media?: MediaAttributes }) {
  const tooltip = useId()
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const letter = mediaLetter(media)
  if (!letter) return null
  const label = mediaLabels[letter]
  return <span className="media-badge" role="img" aria-label={label} tabIndex={0}
    onPointerEnter={event => setAnchor(event.currentTarget.getBoundingClientRect())}
    onPointerLeave={() => setAnchor(null)}
    onFocus={event => setAnchor(event.currentTarget.getBoundingClientRect())}
    onBlur={() => setAnchor(null)}
    onKeyDown={event => { if (event.key === 'Escape') setAnchor(null) }}>
    {letter}
    {anchor && createPortal(<span role="tooltip" id={tooltip} className="media-tooltip"
      style={{ left: Math.max(8, Math.min(anchor.left, window.innerWidth - 208)), top: anchor.bottom + 4 }}>
      {label}
    </span>, document.body)}
  </span>
}

export function MediaKey() {
  return <Menu label="Media key" icon="info"><dl className="media-key">
    {Object.entries(mediaLabels).map(([letter, name]) => <div key={letter}><dt>{letter}</dt><dd>{name}</dd></div>)}
  </dl></Menu>
}
