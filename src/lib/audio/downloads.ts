import { createAudioPlayer } from 'expo-audio'
import { File, Paths } from 'expo-file-system'
import { AppState } from 'react-native'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { readTrackItem } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { DownloadRecord } from '@/lib/musicDb/models'
import { usePlayerStore } from '@/store/player'
import {
  deleteDownloadFile,
  downloadDirectory,
  getDownloadedRecord,
  initializeDownloads,
  useTrackDownloads,
  verifyDownloadedFiles,
} from '@/store/trackDownloads'
import { getActiveProgressiveAudio, getCachedPlaybackAudio } from './playback'
import { resolveSabrAudio } from './sabrAudio'

type MintToken = (
  id: string,
  signal: AbortSignal,
  onStage: (line: string) => void,
) => Promise<Uint8Array>

async function verifyDuration(uri: string, expected: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const player = createAudioPlayer({
    uri,
  })
  try {
    return await new Promise<number>((resolve, reject) => {
      let settled = false
      const done = (result: Error | number) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        listener.remove()
        signal.removeEventListener('abort', abort)
        if (result instanceof Error) reject(result)
        else resolve(result)
      }
      const abort = () => done(new Error('Descarga cancelada'))
      const check = () => {
        const status = player.currentStatus
        if (status.error || status.playbackState === 'failed')
          done(new Error('Archivo de audio inválido'))
        else if (status.isLoaded && status.duration > 0) {
          const duration = Math.round(status.duration * 1000)
          if (expected > 0 && Math.abs(duration - expected) > 2000)
            done(new Error('Duración del audio incompleta'))
          else done(duration)
        }
      }
      const timeout = setTimeout(() => done(new Error('No se pudo verificar el archivo')), 15000)
      const listener = player.addListener('playbackStatusUpdate', check)
      signal.addEventListener('abort', abort, {
        once: true,
      })
      if (signal.aborted) abort()
      else check()
    })
  } finally {
    player.remove()
  }
}

async function waitForPlaybackCache(
  trackId: string,
  signal: AbortSignal,
  progress: (value: number | undefined) => void,
) {
  const active = getActiveProgressiveAudio(trackId)
  if (!active) return undefined
  return new Promise<ReturnType<typeof getCachedPlaybackAudio>>((resolve, reject) => {
    let settled = false
    const finish = (aborted = false) => {
      if (settled) return
      settled = true
      clearInterval(timer)
      signal.removeEventListener('abort', abort)
      if (aborted) reject(new Error('Descarga cancelada'))
      else resolve(getCachedPlaybackAudio(trackId))
    }
    const abort = () => finish(true)
    const update = () => {
      if (active.durationMs > 0)
        progress(Math.min(0.98, active.bufferedUntilMs / active.durationMs))
    }
    const timer = setInterval(update, 350)
    signal.addEventListener('abort', abort, {
      once: true,
    })
    if (signal.aborted) abort()
    else {
      update()
      void active.completed.then(
        () => finish(),
        () => finish(),
      )
    }
  })
}

export function startDownloads(mintToken: MintToken) {
  const store = useTrackDownloads
  const repository = getMusicRepository()
  const retryAt = new Map<string, number>()
  let current:
    | {
        id: string
        controller: AbortController
      }
    | undefined
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let sequence = 0

  initializeDownloads()
  const stopVerification = verifyDownloadedFiles()

  function schedule(delay = 0) {
    if (stopped || current) return
    clearTimeout(timer)
    timer = setTimeout(pump, delay)
  }

  function playbackLoading() {
    const state = usePlayerStore.getState()
    const track = state.queue[state.trackIndex]
    return (
      !!track &&
      state.playRequested &&
      !state.isPlaying &&
      !getDownloadedRecord(track.id, track.catalogItem) &&
      !getCachedPlaybackAudio(track.id)
    )
  }

  async function transfer(record: DownloadRecord, controller: AbortController) {
    const signal = controller.signal
    const fileName = `sori-${Date.now().toString(36)}-${(++sequence).toString(36)}.m4a`
    const partName = fileName.replace('.m4a', '.part.m4a')
    const part = new File(downloadDirectory, partName)
    const destination = new File(downloadDirectory, fileName)
    let owned: Awaited<ReturnType<typeof resolveSabrAudio>> | undefined
    let committed = false
    let releaseCached: (() => void) | undefined
    diagnostic('downloads', 'transfer_started', {
      trackId: record.trackId,
      appState: AppState.currentState,
    })
    try {
      const item = readTrackItem(record.trackId)
      if (!item) throw new Error('Canción no disponible')
      if (Paths.availableDiskSpace < 10 * 1024 * 1024)
        throw new Error('Espacio de almacenamiento insuficiente')
      let source = getCachedPlaybackAudio(record.trackId)
      if (!source)
        source = await waitForPlaybackCache(record.trackId, signal, (value) =>
          store.getState().setProgress(record.trackId, value),
        )
      signal.throwIfAborted()
      if (!source) {
        let lastProgress = 0
        let lastDiagnosticProgress = 0
        owned = await resolveSabrAudio(
          item.id,
          signal,
          (id, workSignal = signal) => mintToken(id, workSignal, () => undefined),
          item,
          (received, total) => {
            if (Date.now() - lastProgress < 200) return
            lastProgress = Date.now()
            if (lastProgress - lastDiagnosticProgress >= 5000) {
              diagnostic('downloads', 'progress', {
                trackId: record.trackId,
                receivedBytes: received,
                totalBytes: total,
              })
              lastDiagnosticProgress = lastProgress
            }
            store
              .getState()
              .setProgress(record.trackId, total ? Math.min(0.98, received / total) : undefined)
          },
          'download',
        )
        source = owned
      }
      signal.throwIfAborted()
      if (source.retain) {
        releaseCached = source.retain()
        if (!releaseCached) throw new Error('Archivo de audio no disponible')
      }
      if (Paths.availableDiskSpace < source.file.size)
        throw new Error('Espacio de almacenamiento insuficiente')
      downloadDirectory.create({
        idempotent: true,
        intermediates: true,
      })
      await source.file.copy(part)
      signal.throwIfAborted()
      const durationMs = await verifyDuration(part.uri, source.durationMs, signal)
      const checksum = part.md5
      if (!checksum || !part.size || part.size !== source.file.size)
        throw new Error('Archivo de audio incompleto')
      const byteSize = part.size
      await part.move(destination)
      signal.throwIfAborted()
      if (!store.getState().records.some((entry) => entry.trackId === record.trackId)) return
      repository.completeDownload(record.trackId, {
        fileName,
        providerId: source.providerId,
        durationMs,
        byteSize,
        checksum,
        recentAlbum: source.recentAlbum,
      })
      committed = true
      diagnostic('downloads', 'transfer_completed', {
        trackId: record.trackId,
        providerId: source.providerId,
        byteSize,
        durationMs,
      })
      retryAt.delete(record.trackId)
    } catch (error) {
      diagnosticFailure(
        'downloads',
        signal.aborted ? 'transfer_cancelled' : 'transfer_failed',
        error,
        {
          trackId: record.trackId,
        },
        signal.aborted ? 'info' : 'warn',
      )
      if (!store.getState().records.some((entry) => entry.trackId === record.trackId)) return
      const message = error instanceof Error ? error.message : 'No se pudo descargar'
      if (signal.aborted) repository.updateDownloadStatus(record.trackId, 'queued')
      else if (
        /network|fetch|conexi[oó]n|timeout|tiempo de espera|http 5\d\d|http 429|webpo|contexto|int[eé]rprete/i.test(
          message,
        )
      ) {
        retryAt.set(record.trackId, Date.now() + 15000)
        diagnostic('downloads', 'retry_scheduled', {
          trackId: record.trackId,
          delayMs: 15000,
        })
        repository.updateDownloadStatus(record.trackId, 'waiting', 'Esperando conexión')
      } else
        repository.updateDownloadStatus(
          record.trackId,
          'failed',
          message.replace(/https?:\/\/\S+/g, '[proveedor]').slice(0, 140),
        )
    } finally {
      if (!committed) {
        deleteDownloadFile(partName)
        deleteDownloadFile(fileName)
      }
      try {
        releaseCached?.()
        if (owned?.release) owned.release()
        else if (owned?.file.exists && !owned.registrySourceId) owned.file.delete()
      } catch {}
      store.getState().setProgress(record.trackId)
      store.getState().refresh()
    }
  }

  function pump() {
    if (stopped || current) return
    const pending = store
      .getState()
      .records.filter((record) => record.status === 'queued' || record.status === 'waiting')
    if (!pending.length) return
    if (playbackLoading()) {
      schedule(1000)
      return
    }
    const record = pending.find(
      (entry) => entry.status === 'queued' || (retryAt.get(entry.trackId) ?? 0) <= Date.now(),
    )
    if (!record) {
      schedule(1000)
      return
    }
    const controller = new AbortController()
    current = {
      id: record.trackId,
      controller,
    }
    repository.updateDownloadStatus(record.trackId, 'downloading')
    store.getState().refresh()
    void transfer(record, controller)
      .catch((error) => {
        if (__DEV__) console.warn('[Downloads]', error instanceof Error ? error.name : 'Error')
      })
      .finally(() => {
        current = undefined
        schedule()
      })
  }

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.records === previous.records) return
    if (current && !state.records.some((record) => record.trackId === current?.id))
      current.controller.abort()
    schedule()
  })
  const playback = usePlayerStore.subscribe((state, previous) => {
    if (
      (state.playbackId !== previous.playbackId ||
        state.playRequested !== previous.playRequested) &&
      playbackLoading()
    )
      current?.controller.abort()
    if (
      state.playbackId !== previous.playbackId ||
      state.playRequested !== previous.playRequested ||
      state.isPlaying !== previous.isPlaying
    )
      schedule()
  })
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      retryAt.clear()
      schedule()
    }
  })
  schedule()
  return () => {
    stopped = true
    stopVerification()
    clearTimeout(timer)
    current?.controller.abort()
    unsubscribe()
    playback()
    appState.remove()
  }
}
