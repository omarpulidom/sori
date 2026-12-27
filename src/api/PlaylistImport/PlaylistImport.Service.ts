import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { translateNow } from '@/lib/i18n'
import { chooseMatch } from './PlaylistImport.Match'
import { parsePlaylistFile, parseSpotifyEmbed } from './PlaylistImport.Parser'
import {
  type ImportDraft,
  ImportDraftSchema,
  type ImportedTrack,
  type ImportSource,
} from './PlaylistImport.Schemas'

function normalizeLink(input: string, source: ImportSource) {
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
    if (id && /^[a-zA-Z0-9_-]+$/.test(id)) return id.replace(/^VL/, '')
  }
  if (source === 'spotify' && url.hostname === 'open.spotify.com') {
    const id = url.pathname.match(/\/(?:intl-[a-z-]+\/)?playlist\/([a-zA-Z0-9]+)\/?$/)?.[1]
    if (id) return id
  }
  throw new Error('El enlace no corresponde a una playlist compatible.')
}

export class PlaylistImportService {
  static async fromLink(
    source: 'youtube' | 'spotify',
    input: string,
    signal: AbortSignal,
  ): Promise<ImportDraft> {
    let target = input
    if (source === 'spotify') {
      try {
        const url = new URL(input)
        if (
          url.protocol === 'https:' &&
          !url.username &&
          !url.password &&
          [
            'spotify.link',
            'spoti.fi',
          ].includes(url.hostname)
        ) {
          const response = await fetch(url.toString(), {
            signal,
          })
          if (!response.ok) throw new Error('No se pudo abrir el enlace de Spotify.')
          target = response.url
        }
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof Error && error.message.startsWith('No se pudo')) throw error
      }
    }
    const id = normalizeLink(target, source)
    let data: Omit<ImportDraft, 'id' | 'source'>
    if (source === 'youtube') {
      const playlist = await CatalogService.readPlaylistForImport(id, signal, translateNow)
      data = {
        ...playlist,
        sourceUrl: `https://music.youtube.com/playlist?list=${id}`,
        tracks: playlist.tracks.map((track) => ({
          ...track,
          state: 'match' in track && track.match ? 'matched' : 'pending',
        })),
      }
    } else {
      const response = await fetch(`https://open.spotify.com/embed/playlist/${id}`, {
        signal,
      })
      if (!response.ok)
        throw new Error(
          'No se pudo leer la playlist pública de Spotify. Intenta importarla desde un archivo.',
        )
      data = parseSpotifyEmbed(await response.text(), id, translateNow('Playlist de Spotify'))
    }
    signal.throwIfAborted()
    return ImportDraftSchema.parse({
      ...data,
      id: PlaylistImportService.id(),
      source,
    })
  }

  static fromFile(text: string, name: string) {
    return ImportDraftSchema.parse({
      ...parsePlaylistFile(text, name, translateNow('Playlist importada')),
      id: PlaylistImportService.id(),
      source: 'file',
    })
  }

  static async resolve(track: ImportedTrack, signal: AbortSignal) {
    const query = [
      track.title,
      track.artist,
    ]
      .filter(Boolean)
      .join(' ')
    return chooseMatch(track, await CatalogService.search(query, 'song', signal))
  }

  private static id() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  }
}
