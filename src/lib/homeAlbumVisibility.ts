export type Rect = {
  x: number
  y: number
  width: number
  height: number
}

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  }
}

export function rankVisibleAlbums<
  T extends {
    id: string
    frame: Rect
    rail: Rect
  },
>(albums: T[], viewport: Rect): T[] {
  const visible = albums.flatMap((album) => {
    const frame = intersect(intersect(album.frame, album.rail), viewport)
    const area = frame.width * frame.height
    return area > 0
      ? [
          {
            album,
            area,
            fraction: area / (album.frame.width * album.frame.height),
          },
        ]
      : []
  })
  visible.sort((a, b) => b.fraction - a.fraction || b.area - a.area)
  const ids = new Set<string>()
  return visible.flatMap(({ album }) => {
    if (ids.has(album.id)) return []
    ids.add(album.id)
    return [
      album,
    ]
  })
}
