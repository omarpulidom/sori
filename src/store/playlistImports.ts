import { create } from 'zustand'
import {
  found,
  importCheckpoint,
  resolveImport,
} from '@/api/PlaylistImport/PlaylistImport.Progress'
import { type ImportDraft, ImportDraftSchema } from '@/api/PlaylistImport/PlaylistImport.Schemas'
import { PlaylistImportService } from '@/api/PlaylistImport/PlaylistImport.Service'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { measureWork, utf8Length } from '@/lib/diagnostics/performance'
import { knownMessage, type Message } from '@/lib/i18n'
import { getMusicRepository } from '@/lib/musicDb/database'
import { usePlaylistStore } from './playlists'

function readDrafts(revisions: Map<string, number>) {
  return getMusicRepository()
    .readPlaylistImports()
    .flatMap((row) => {
      if (row.playlistId) return []
      try {
        const result = ImportDraftSchema.safeParse(JSON.parse(row.draft))
        if (result.success) revisions.set(row.id, row.revision)
        return result.success
          ? [
              result.data,
            ]
          : []
      } catch {
        return []
      }
    })
}

type State = {
  load: () => void
  drafts: ImportDraft[]
  active?: string
  processing: number[]
  processed: number
  failure?: {
    id: string
    message: Message
  }
  notifiedId?: string
  completed?: {
    id: string
    playlistId: string
  }
  start: (draft: ImportDraft, retry?: boolean) => void
  pause: () => void
  edit: (draft: ImportDraft) => boolean
  save: (draft: ImportDraft) => void
  remove: (id: string) => void
}

// The job belongs to the app session. Leaving the import route does not cancel it.
export const usePlaylistImports = create<State>((set, get) => {
  let controller: AbortController | undefined
  let loaded = false
  const revisions = new Map<string, number>()

  function persist(
    draft: ImportDraft,
    processing: number[],
    processed: number,
    changes?: number[],
  ) {
    measureWork('import_save', (fields) => {
      fields.count = draft.tracks.length
      const previous = get().drafts.find((item) => item.id === draft.id)
      const checkpoint = importCheckpoint(draft, revisions.get(draft.id) ?? 0, previous, changes)
      fields.bytes = utf8Length(checkpoint.header) + utf8Length(checkpoint.rows)
      getMusicRepository().checkpointPlaylistImport(checkpoint)
      revisions.set(draft.id, checkpoint.revision + 1)
    })
    set((state) => ({
      drafts: [
        draft,
        ...state.drafts.filter((item) => item.id !== draft.id),
      ],
      processing,
      processed,
    }))
  }

  function finish(draft: ImportDraft) {
    const songs = draft.tracks.flatMap((track) =>
      found(track) && track.match
        ? [
            track.match,
          ]
        : [],
    )
    if (!songs.length || !draft.title.trim()) return
    const playlistId = measureWork('import_finish', (fields) => {
      fields.count = songs.length
      return usePlaylistStore.getState().finishImport(
        draft.id,
        {
          title: draft.title.trim(),
          artworkUri: draft.artworkUri,
        },
        songs,
        revisions.get(draft.id) ?? 0,
      )
    })
    set((state) => ({
      drafts: state.drafts.filter((item) => item.id !== draft.id),
      completed: {
        id: draft.id,
        playlistId,
      },
      failure: undefined,
    }))
    revisions.delete(draft.id)
    diagnostic('import', 'saved', {
      source: draft.source,
      trackCount: songs.length,
    })
  }

  function fail(id: string, cause: unknown, saving: boolean) {
    diagnosticFailure('import', saving ? 'save_failed' : 'failed', cause)
    set({
      failure: {
        id,
        message: knownMessage(
          cause,
          saving ? 'No se pudo guardar la playlist.' : 'No se pudo importar. Inténtalo de nuevo.',
        ),
      },
    })
  }

  return {
    drafts: [],
    processed: 0,
    processing: [],
    load: () => {
      if (loaded) return
      set({
        drafts: readDrafts(revisions),
      })
      loaded = true
    },
    start: async (draft, retry = false) => {
      if (controller || get().completed?.id === draft.id) return
      const request = new AbortController()
      controller = request
      set({
        active: draft.id,
        failure: undefined,
        processing: [],
      })
      diagnostic('import', 'started', {
        source: draft.source,
        retry,
      })
      let saving = false
      try {
        const current = await resolveImport(
          draft,
          request.signal,
          PlaylistImportService.resolve,
          persist,
          retry,
        )
        request.signal.throwIfAborted()
        diagnostic('import', 'resolution_completed', {
          source: current.source,
          trackCount: current.tracks.length,
        })
        if (current.tracks.length && current.tracks.every(found)) {
          saving = true
          finish(current)
        }
      } catch (cause) {
        if (!request.signal.aborted) fail(draft.id, cause, saving)
      } finally {
        if (controller === request) {
          controller = undefined
          set({
            active: undefined,
            processing: [],
          })
        }
      }
    },
    pause: () => {
      controller?.abort()
      controller = undefined
      set({
        active: undefined,
        processing: [],
      })
    },
    edit: (draft) => {
      if (get().active === draft.id) return false
      try {
        persist(draft, get().processing, get().processed)
        set({
          failure: undefined,
        })
        return true
      } catch (cause) {
        fail(draft.id, cause, true)
        return false
      }
    },
    save: (draft) => {
      if (get().active === draft.id || !get().drafts.includes(draft)) return
      try {
        finish(draft)
      } catch (cause) {
        fail(draft.id, cause, true)
      }
    },
    remove: (id) => {
      if (get().active === id) return
      try {
        getMusicRepository().removePlaylistImport(id)
        revisions.delete(id)
        set((state) => ({
          drafts: state.drafts.filter((item) => item.id !== id),
        }))
      } catch (cause) {
        fail(id, cause, true)
      }
    },
  }
})
