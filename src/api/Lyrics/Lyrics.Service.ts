import Constants from 'expo-constants'
import { HTTPError } from 'ky'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { req } from '@/api/req'
import { artistCreditNames, artistNameKey } from '@/lib/musicReleaseAudience'
import { parseLrc } from './Lyrics.Parser'
import { type LrcRecord, LrcRecordSchema, type Lyrics, type LyricsTrack } from './Lyrics.Schemas'

const baseUrl = 'https://lrclib.net/api'
const client = `Sori/${Constants.expoConfig?.version ?? '0.0.1'} (https://github.com/omarpulidom/sori)`
let retryAfter = 0

function cleanTitle(title: string) {
  return title
    .replace(
      /\s*[([]\s*(?:official\s+)?(?:music\s+)?(?:video|audio|lyrics?|visualizer|hd|4k)\b[^)\]]*[)\]]/gi,
      '',
    )
    .replace(/\s*[-–|]\s*(?:official\s+(?:video|audio)|lyric[s]?\s+video)\s*$/i, '')
    .trim()
}

function cleanArtist(artist: string) {
  return artist.replace(/\s*-\s*topic\s*$|\s*vevo\s*$|\s+official\s*$/gi, '').trim()
}

function toLyrics(record: LrcRecord): Lyrics | null {
  const source = 'LRCLIB'
  if (record.instrumental)
    return {
      kind: 'instrumental',
      source,
    }
  const lines = parseLrc(record.syncedLyrics ?? '')
  if (lines.length)
    return {
      kind: 'synced',
      source,
      lines,
    }
  const text = record.plainLyrics?.trim()
  return text
    ? {
        kind: 'plain',
        source,
        text,
      }
    : null
}

async function request(path: string, searchParams: Record<string, string>, signal?: AbortSignal) {
  if (Date.now() < retryAfter) throw new Error('LRCLIB está temporalmente ocupado')
  try {
    return await req
      .get(`${baseUrl}/${path}`, {
        searchParams,
        headers: {
          'User-Agent': client,
        },
        signal,
      })
      .json()
  } catch (error) {
    if (error instanceof HTTPError) {
      if (error.response.status === 404) return null
      if (error.response.status === 429 || error.response.status === 503) {
        const header = error.response.headers.get('Retry-After')
        const seconds = header === null ? NaN : Number(header)
        const delay = Number.isFinite(seconds)
          ? seconds * 1000
          : Date.parse(header ?? '') - Date.now()
        const wait = Number.isFinite(delay) ? Math.max(0, delay) : 60_000
        retryAfter = Date.now() + wait + Math.random() * 0.3 * wait
      }
    }
    throw error
  }
}

async function lrclib(track: LyricsTrack, signal?: AbortSignal): Promise<Lyrics | null> {
  const title = cleanTitle(track.title)
  const artist = cleanArtist(track.artist)
  if (!title || !artist) return null
  const duration = Math.round(track.durationMs / 1000)
  const params: Record<string, string> = {
    track_name: title,
    artist_name: artist,
  }
  if (track.albumTitle) params.album_name = track.albumTitle
  if (duration >= 1 && duration <= 3600) params.duration = String(duration)

  const data = await request('get', params, signal)
  const exact = data === null ? null : toLyrics(LrcRecordSchema.parse(data))
  if (exact?.kind === 'synced' || exact?.kind === 'instrumental') return exact

  try {
    const results = await request(
      'search',
      {
        q: `${title} ${artist}`,
      },
      signal,
    )
    if (results === null) return exact
    const artistKeys = artistCreditNames(artist)
    const matches = LrcRecordSchema.array()
      .parse(results)
      .filter(
        (record) =>
          artistNameKey(cleanTitle(record.trackName)) === artistNameKey(title) &&
          artistCreditNames(cleanArtist(record.artistName)).some((name) =>
            artistKeys.includes(name),
          ) &&
          (duration <= 0 || Math.abs(record.duration - duration) <= 3),
      )
    matches.sort(
      (a, b) =>
        Number(artistNameKey(b.albumName) === artistNameKey(track.albumTitle)) -
          Number(artistNameKey(a.albumName) === artistNameKey(track.albumTitle)) ||
        Math.abs(a.duration - duration) - Math.abs(b.duration - duration),
    )
    const candidates = matches.map(toLyrics)
    return (
      candidates.find((result) => result?.kind === 'synced') ??
      exact ??
      candidates.find((result) => result !== null) ??
      null
    )
  } catch (error) {
    signal?.throwIfAborted()
    if (exact) return exact
    throw error
  }
}

export class LyricsService {
  static async get(track: LyricsTrack, signal?: AbortSignal): Promise<Lyrics | null> {
    let fallback: Lyrics | null = null
    let failure: unknown
    try {
      fallback = await lrclib(track, signal)
      if (fallback?.kind === 'synced' || fallback?.kind === 'instrumental') return fallback
    } catch (error) {
      signal?.throwIfAborted()
      failure = error
    }
    if (fallback) return fallback
    if (track.providerId) {
      try {
        const lyrics = await CatalogService.lyrics(track.providerId, signal)
        if (lyrics)
          return {
            kind: 'plain',
            source: lyrics.source,
            text: lyrics.text,
          }
      } catch (error) {
        signal?.throwIfAborted()
        failure ??= error
      }
    }
    if (failure) throw failure
    return null
  }
}
