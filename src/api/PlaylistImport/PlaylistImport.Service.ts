import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { translateNow } from '@/lib/i18n'
import { isSpotifyShortLink, normalizeLink } from './PlaylistImport.Link'
import { chooseMatch } from './PlaylistImport.Match'
import { parsePlaylistFile, parseSpotifyEmbed } from './PlaylistImport.Parser'
import { type ImportDraft, ImportDraftSchema, type ImportedTrack } from './PlaylistImport.Schemas'

export class PlaylistImportService {
  static async fromLink(
    source: 'youtube' | 'spotify',
    input: string,
    signal: AbortSignal,
  ): Promise<ImportDraft> {
    let target = input
    if (source === 'spotify' && /^https:/i.test(input.trim())) {
      const url = new URL(input.trim())
      if (isSpotifyShortLink(url)) {
        const response = await fetch(url.toString(), {
          signal,
        })
        if (!response.ok) throw new Error('No se pudo abrir el enlace de Spotify.')
        target = response.url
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
      if (!response.ok) throw new Error('No se pudo leer la playlist pública de Spotify.')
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
