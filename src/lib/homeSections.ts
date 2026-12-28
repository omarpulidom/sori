export const homeSectionLabels = {
  'recently-added': 'Agregados recientemente',
  'recently-played': 'Reproducidos recientemente',
  'last-releases': 'Últimos lanzamientos',
  playlists: 'Playlists',
} as const

export type HomeSection = keyof typeof homeSectionLabels

export const defaultHomeSectionOrder = Object.keys(homeSectionLabels) as HomeSection[]

export function normalizeHomeSectionOrder(value: unknown): HomeSection[] {
  if (!Array.isArray(value)) return defaultHomeSectionOrder

  const order = new Set<HomeSection>()
  for (const id of value) {
    if (typeof id === 'string' && Object.hasOwn(homeSectionLabels, id)) {
      order.add(id as HomeSection)
    }
  }
  for (const id of defaultHomeSectionOrder) order.add(id)
  return Array.from(order)
}

export function homeArtworkRailHeight(artworkSize: number, fontScale: number) {
  const titleHeight = Math.ceil(16 * fontScale)
  const subtitleHeight = Math.ceil(14 * fontScale)
  return artworkSize + 4 + titleHeight + 2 + subtitleHeight + 4
}

export function moveHomeSection(order: HomeSection[], from: number, to: number) {
  if (from === to || !order[from] || !order[to]) return order
  const next = order.slice()
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}
