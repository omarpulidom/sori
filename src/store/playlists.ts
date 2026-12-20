import { create } from 'zustand'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { catalogTrackId, readTrackItem } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { PlaylistData } from '@/lib/musicDb/models'
import { withMusicPersistence } from '@/lib/musicDb/persistence'

type PlaylistState = PlaylistData & {
  markPlayed: (id: string) => void
  addTracks: (id: string, trackIds: readonly string[], songs?: readonly CatalogItem[]) => void
  addCatalogSongs: (id: string, songs: readonly CatalogItem[]) => void
  saveCatalogPlaylist: (item: CatalogItem, songs: readonly CatalogItem[]) => string
  removeTrack: (id: string, trackId: string) => void
  toggleFavorite: (id: string) => void
  rename: (id: string, title: string) => void
  removeFromLibrary: (id: string) => void
}

export const usePlaylistStore = create<PlaylistState>()(
  withMusicPersistence<PlaylistState, PlaylistData>(
    (set, get) => ({
      playlists: [],
      addCatalogSongs: (id, songs) =>
        get().addTracks(
          id,
          songs.filter((song) => song.kind === 'song').map(catalogTrackId),
          songs,
        ),
      saveCatalogPlaylist: (item, songs) => {
        getMusicRepository().rememberCatalogItem(item)
        const id = `youtube-music:playlist:${item.id}`
        const tracks = [
          ...new Map(
            songs
              .filter((song) => song.kind === 'song')
              .map((song) => [
                song.id,
                song,
              ]),
          ).values(),
        ]
        getMusicRepository().rememberCatalogItems(tracks)
        set((state) => {
          const existing = state.playlists.find((playlist) => playlist.id === id)
          if (existing)
            return {
              playlists: state.playlists.map((playlist) =>
                playlist.id === id
                  ? {
                      ...playlist,
                      removedFromLibrary: false,
                    }
                  : playlist,
              ),
            }
          const now = Date.now()
          return {
            playlists: [
              ...state.playlists,
              {
                id,
                title: item.title,
                trackIds: tracks.map(catalogTrackId),
                artworkUri: item.artworkUri,
                addedAt: now,
                updatedAt: now,
                lastPlayedAt: 0,
              },
            ],
          }
        })
        return id
      },
      toggleFavorite: (id) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id
              ? {
                  ...playlist,
                  isFavorite: !playlist.isFavorite,
                }
              : playlist,
          ),
        })),
      rename: (id, title) => {
        const name = title.trim()
        if (!name) return
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id && playlist.title !== name
              ? {
                  ...playlist,
                  title: name,
                  updatedAt: Date.now(),
                }
              : playlist,
          ),
        }))
      },
      removeFromLibrary: (id) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id
              ? {
                  ...playlist,
                  removedFromLibrary: true,
                }
              : playlist,
          ),
        })),
      addTracks: (id, trackIds, songs = []) => {
        getMusicRepository().rememberCatalogItems(songs.filter((song) => song.kind === 'song'))
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (playlist.id !== id || playlist.removedFromLibrary) return playlist
            const additions = [
              ...new Set(trackIds),
            ].filter((trackId) => !playlist.trackIds.includes(trackId) && readTrackItem(trackId))
            if (!additions.length) return playlist
            return {
              ...playlist,
              trackIds: [
                ...playlist.trackIds,
                ...additions,
              ],
              updatedAt: Date.now(),
            }
          }),
        }))
      },
      removeTrack: (id, trackId) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id && playlist.trackIds.includes(trackId)
              ? {
                  ...playlist,
                  trackIds: playlist.trackIds.filter((item) => item !== trackId),
                  updatedAt: Date.now(),
                }
              : playlist,
          ),
        })),
      markPlayed: (id) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id
              ? {
                  ...playlist,
                  lastPlayedAt: Date.now(),
                }
              : playlist,
          ),
        })),
    }),
    {
      read: () => getMusicRepository().readPlaylists(),
      select: ({ playlists }) => ({
        playlists,
      }),
      write: (next, previous) => getMusicRepository().writePlaylists(next, previous),
    },
  ),
)
