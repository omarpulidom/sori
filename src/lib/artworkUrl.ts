export const ARTWORK_MAX_PIXELS = 1024

// Request a useful resolution from Google Music. The local optimizer independently
// checks and limits the actual decoded dimensions.
export function fullArtworkUri(uri: string) {
  if (
    !/^https:\/\/(?:lh\d+\.googleusercontent\.com|yt3\.(?:googleusercontent\.com|ggpht\.com))\//i.test(
      uri,
    )
  )
    return uri
  return uri.replace(
    /=(?:w(\d+)-h(\d+)|s(\d+))(?=-|$|\?)/,
    (match, width: string | undefined, height: string | undefined, size: string | undefined) => {
      if (size) return `=s${ARTWORK_MAX_PIXELS}`
      const w = Number(width)
      const h = Number(height)
      const largest = Math.max(w, h)
      if (!largest) return match
      const scale = ARTWORK_MAX_PIXELS / largest
      return `=w${Math.round(w * scale)}-h${Math.round(h * scale)}`
    },
  )
}
