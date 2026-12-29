export type LinkService = 'youtube' | 'spotify'

export function isSpotifyShortLink(url: URL) {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    (url.hostname === 'spotify.link' || url.hostname === 'spoti.fi')
  )
}

export function detectLink(input: string): LinkService | undefined {
  const text = input.trim()
  if (/^spotify:playlist:[a-zA-Z0-9]+$/.test(text)) return 'spotify'
  if (/^(?:VL)?(?:PL|OLAK5uy_|RD|UU|FL|LL)[a-zA-Z0-9_-]{10,}$/.test(text)) return 'youtube'
  if (!/^https:\/\//i.test(text)) return
  try {
    const url = new URL(text)
    if (isSpotifyShortLink(url)) return 'spotify'
    const service = url.hostname === 'open.spotify.com' ? 'spotify' : 'youtube'
    normalizeLink(text, service)
    return service
  } catch {
    return undefined
  }
}

export function normalizeLink(input: string, source: LinkService) {
  const text = input.trim()
  if (source === 'youtube' && /^(?:VL)?[a-zA-Z0-9_-]{12,}$/.test(text))
    return text.replace(/^VL/, '')
  if (source === 'spotify' && /^spotify:playlist:[a-zA-Z0-9]+$/.test(text))
    return text.split(':')[2]
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error('Introduce un enlace válido de playlist.')
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('Introduce un enlace HTTPS válido.')
  if (
    source === 'youtube' &&
    [
      'youtube.com',
      'www.youtube.com',
      'music.youtube.com',
      'm.youtube.com',
      'youtu.be',
    ].includes(url.hostname)
  ) {
    const id = url.searchParams.get('list')
    if (id && id !== 'VL' && /^[a-zA-Z0-9_-]+$/.test(id)) return id.replace(/^VL/, '')
  }
  if (source === 'spotify' && url.hostname === 'open.spotify.com') {
    const id = url.pathname.match(/^\/(?:intl-[a-z-]+\/)?playlist\/([a-zA-Z0-9]+)\/?$/)?.[1]
    if (id) return id
  }
  throw new Error('El enlace no corresponde a una playlist compatible.')
}

// Public import accepts playlist URLs only. Internal identifiers are not URLs.
export function playlistUrlService(input: string) {
  const text = input.trim()
  if (!/^https:\/\/[^\s\\]+$/i.test(text)) return
  const service = detectLink(text)
  if (!service) return
  const url = new URL(text)
  if (url.port || (isSpotifyShortLink(url) && !/^\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname))) return
  return service
}
