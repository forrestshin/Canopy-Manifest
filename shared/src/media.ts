export interface MediaAttributes {
  photos: boolean
  video: boolean
  flyer: boolean
}

export const mediaLabels = {
  P: 'Photos package', V: 'Video package', B: 'Photos and video package', U: 'Ultimate package with media flyer',
} as const
export type MediaLetter = keyof typeof mediaLabels

export function mediaLetter(media?: MediaAttributes | null): MediaLetter | null {
  if (media?.flyer) return 'U'
  if (media?.photos && media.video) return 'B'
  if (media?.photos) return 'P'
  if (media?.video) return 'V'
  return null
}

export function mediaAttributes(row: { photos?: unknown; video?: unknown; flyer?: unknown }): MediaAttributes {
  return { photos: Boolean(row.photos), video: Boolean(row.video), flyer: Boolean(row.flyer) }
}
