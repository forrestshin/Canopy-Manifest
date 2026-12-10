import type { JumpType, TrayPerson } from './customers.js'

export interface MediaAttributes {
  photos: boolean
  video: boolean
  flyer: boolean
}

export const mediaLabels = {
  N: 'No media package',
  P: 'Photos package', V: 'Video package', B: 'Photos and video package', U: 'Ultimate package with media flyer',
} as const
export type MediaLetter = keyof typeof mediaLabels

export function mediaLetter(media?: MediaAttributes | null): MediaLetter {
  if (media?.flyer) return 'U'
  if (media?.photos && media.video) return 'B'
  if (media?.photos) return 'P'
  if (media?.video) return 'V'
  return 'N'
}

export function customerMediaLetter(type: JumpType | TrayPerson['blockType'], media?: MediaAttributes | null) {
  return type === 'tandem' || type === 'tandem_passenger' ? mediaLetter(media) : null
}

export const mediaNames: Record<MediaLetter, string> = {
  N: 'none', P: 'Photos', V: 'Video', B: 'Photos and video', U: 'Ultimate',
}

export function mediaAttributes(row: { photos?: unknown; video?: unknown; flyer?: unknown }): MediaAttributes {
  return { photos: Boolean(row.photos), video: Boolean(row.video), flyer: Boolean(row.flyer) }
}
