import { CatalogItemSchema } from '@/api/Catalog/Catalog.Schemas'
import { type ImportedTrack, ImportedTrackSchema } from './PlaylistImport.Schemas'

type RecordValue = Record<string, unknown>

export function object(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : {}
}

function string(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function name(value: unknown): string | undefined {
  return string(value) ?? string(object(value).name) ?? string(object(value).title)
}

function artist(value: unknown) {
  return Array.isArray(value)
    ? value.map(name).filter(Boolean).join(', ') || undefined
    : name(value)
}

function duration(value: unknown, seconds = false) {
  if (typeof value === 'string' && /^\d+:\d{2}(?::\d{2})?$/.test(value)) {
    return value.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000
  }
  const number = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(number) && number > 0
    ? Math.round(number * (seconds ? 1000 : 1))
    : undefined
}

export function youtubeId(value: unknown): string | undefined {
  const text = string(value)
  if (!text) return
  if (/^[a-zA-Z0-9_-]{11}$/.test(text)) return text
  if (text.startsWith('youtube-music:')) return youtubeId(text.slice(14))
  try {
    const url = new URL(text)
    if (url.hostname === 'youtu.be') return youtubeId(url.pathname.slice(1))
    if (
      [
        'youtube.com',
        'www.youtube.com',
        'music.youtube.com',
        'm.youtube.com',
      ].includes(url.hostname)
    )
      return youtubeId(url.searchParams.get('v'))
  } catch {}
}

export function parseTrack(value: unknown): ImportedTrack | undefined {
  const outer = object(value)
  const row = {
    ...outer,
    ...object(outer.track ?? outer.item),
  }
  const title = string(row.title ?? row.name ?? row.trackName ?? row.track_name)
  if (!title) return
  const parsed = CatalogItemSchema.safeParse(row)
  const match =
    parsed.success && parsed.data.kind === 'song' && youtubeId(parsed.data.id)
      ? parsed.data
      : undefined
  const id = youtubeId(
    row.youtubeId ?? row.videoId ?? row.video_id ?? row.youtube_id ?? row.url ?? row.id,
  )
  return ImportedTrackSchema.parse({
    title,
    artist: artist(row.artists ?? row.artist ?? row.subtitle ?? row.artistName),
    album: name(row.album ?? row.albumName),
    durationMs:
      duration(row.durationMs ?? row.duration_ms ?? row.durationMilliseconds) ??
      duration(row.durationSeconds ?? row.duration_seconds, true) ??
      duration(row.duration),
    sourceId: string(row.sourceId ?? row.uri ?? row.id),
    youtubeId: id,
    isrc: string(row.isrc ?? object(row.external_ids).isrc),
    state: match ? 'matched' : 'pending',
    match,
  })
}

// RFC-style CSV quoting also handles embedded separators, quotes and newlines.
function rows(text: string, delimiter: string) {
  const result: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"'
        index++
      } else quoted = !quoted
    } else if (!quoted && char === delimiter) {
      row.push(cell)
      cell = ''
    } else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[index + 1] === '\n') index++
      row.push(cell)
      if (row.some((value) => value.trim())) result.push(row)
      row = []
      cell = ''
    } else cell += char
  }
  if (quoted) throw new Error('El archivo CSV contiene comillas sin cerrar.')
  row.push(cell)
  if (row.some((value) => value.trim())) result.push(row)
  return result
}

function key(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function readCsv(text: string) {
  const parsed = [
    ',',
    ';',
    '\t',
  ]
    .map((delimiter) => rows(text, delimiter))
    .sort((a, b) => (b[0]?.length ?? 0) - (a[0]?.length ?? 0))[0]
  const headers = parsed[0]?.map(key) ?? []
  const column = (...aliases: string[]) => headers.findIndex((header) => aliases.includes(header))
  const title = column('trackname', 'title', 'name', 'track', 'song', 'cancion', 'titulo')
  if (title < 0) throw new Error('El CSV debe incluir una columna de título o nombre de canción.')
  return parsed.slice(1).map((row) => {
    const value = parseTrack({
      title: row[title],
      artist:
        row[column('artist', 'artists', 'artistname', 'artistnames', 'artista', 'interprete')],
      album: row[column('album', 'albumname')],
      durationMs: row[column('durationms', 'durationmilliseconds')],
      durationSeconds: row[column('durationseconds', 'durationsec')],
      duration: row[column('duration', 'duracion')],
      youtubeId: row[column('youtubeid', 'videoid', 'youtubeurl', 'url')],
      sourceId: row[column('trackuri', 'uri', 'id', 'spotifyid')],
      isrc: row[column('isrc')],
    })
    if (!value) throw new Error('El CSV contiene una canción sin título.')
    return value
  })
}

export function parsePlaylistFile(
  text: string,
  fileName: string,
  fallbackTitle = 'Playlist importada',
) {
  const raw = text.replace(/^\uFEFF/, '').trim()
  if (!raw) throw new Error('El archivo está vacío.')
  let title = fileName.replace(/\.[^.]+$/, '') || fallbackTitle
  let artworkUri: string | undefined
  let tracks: ImportedTrack[]
  if (raw.startsWith('{') || raw.startsWith('[')) {
    const data: unknown = JSON.parse(raw)
    const root = object(data)
    const playlist = object(root.playlist)
    title = name(playlist) ?? name(root) ?? title
    const cover = string(playlist.artworkUri ?? root.artworkUri)
    artworkUri = cover?.startsWith('https://') ? cover : undefined
    const items = Array.isArray(data)
      ? data
      : (playlist.tracks ?? playlist.items ?? root.tracks ?? root.items)
    if (!Array.isArray(items)) throw new Error('El JSON debe contener una lista de canciones.')
    tracks = items.flatMap((item) => {
      const track = parseTrack(item)
      return track
        ? [
            track,
          ]
        : []
    })
    if (tracks.length !== items.length)
      throw new Error('El JSON contiene canciones sin título o datos inválidos.')
  } else tracks = readCsv(raw)
  if (!tracks.length) throw new Error('No se encontraron canciones en el archivo.')
  return {
    title,
    artworkUri,
    tracks,
  }
}

export function parseSpotifyEmbed(html: string, id: string, fallbackTitle = 'Playlist de Spotify') {
  const payload = html.match(
    /<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i,
  )?.[1]
  if (!payload)
    throw new Error('Spotify no entregó los datos de esta playlist. Importa un archivo CSV o JSON.')
  const root = object(JSON.parse(payload))
  const state = object(object(object(root.props).pageProps).state)
  const entity = object(object(state.data).entity)
  const list = entity.trackList ?? object(entity.tracks).items
  if (!Array.isArray(list) || !list.length)
    throw new Error('Spotify no entregó las canciones. Importa un archivo CSV o JSON.')
  const total = [
    entity.totalTracks,
    entity.trackCount,
    entity.totalCount,
    entity.total,
    object(entity.tracks).total,
  ]
    .map((value) => Number(value))
    .find((value) => Number.isInteger(value) && value > 0)
  if (
    (total !== undefined && total !== list.length) ||
    entity.hasMore === true ||
    object(entity.tracks).next
  )
    throw new Error(
      'Spotify solo devolvió una parte de la playlist. Importa un archivo CSV o JSON para conservar todas las canciones.',
    )
  const tracks = list.map((value) => parseTrack(value))
  if (tracks.some((track) => !track))
    throw new Error('Spotify devolvió canciones incompletas. Usa un archivo CSV o JSON.')
  const images = object(entity.coverArt).sources
  const artworkUri = Array.isArray(images) ? string(object(images[0]).url) : undefined
  return {
    title: name(entity) ?? fallbackTitle,
    artworkUri,
    sourceUrl: `https://open.spotify.com/playlist/${id}`,
    warning:
      total === undefined
        ? 'Spotify no indicó el total de canciones. Comprueba la cantidad antes de guardar.'
        : undefined,
    tracks: tracks.filter((track): track is ImportedTrack => !!track),
  }
}
