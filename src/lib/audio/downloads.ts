import { createAudioPlayer } from 'expo-audio'
import { File, Paths } from 'expo-file-system'
import { AppState } from 'react-native'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { storageMMKV } from '@/lib/mmkv/stores'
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
import { useViewPreferences } from '@/store/viewPreferences'
import { createDownloadTask } from './downloadTask'
import { startLibraryDownloads } from './libraryDownloads'
import { configureNativeAudioRegistry, nativeAudioRegistry } from './nativeAudioRegistry'
import { getActiveProgressiveAudio, getCachedPlaybackAudio } from './playback'
import { resolveSabrAudio } from './sabrAudio'
import type { SourcePurpose } from './sourceResolution'

const batchKey = 'downloads.continued.ids.v1'

function readBatch(): string[] {
  try {
    const value: unknown = JSON.parse(storageMMKV.getString(batchKey) ?? '[]')
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

type MintToken = (
  id: string,
  signal: AbortSignal,
  onStage: (line: string) => void,
  purpose?: SourcePurpose,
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
  const firstTransfers = new Map<Set<string>, number>()

  let interrupted = false
  let planning = false
  initializeDownloads()
  store.setState({
    offline: nativeAudioRegistry?.downloadNetworkConnected?.() === false,
  })
  let activityUpdates = Promise.resolve()
  const task = createDownloadTask(
    store.getState,
    () => {
      interrupted = true
      current?.controller.abort()
    },
    undefined,
    {
      load: readBatch,
      activity: (state) => {
        if (!nativeAudioRegistry?.syncDownloadActivity) return
        const payload = state ? JSON.stringify(state) : null
        activityUpdates = activityUpdates
          .then(() => nativeAudioRegistry?.syncDownloadActivity?.(payload))
          .catch(() => diagnostic('downloads', 'recovery_activity_sync_failed'))
      },
      save: (ids) => {
        try {
          if (ids.length) storageMMKV.set(batchKey, JSON.stringify(ids))
          else storageMMKV.remove(batchKey)
        } catch {
          diagnostic('downloads', 'continued_batch_save_failed')
        }
      },
    },
  )

  function setConnectivity(connected: boolean) {
    if (stopped || store.getState().offline === !connected) return
    store.setState({
      offline: !connected,
    })
    task.update()
    if (connected) {
      retryAt.clear()
      schedule()
    } else {
      clearTimeout(timer)
      if (current && !getCachedPlaybackAudio(current.id)) current.controller.abort()
    }
    diagnostic('downloads', connected ? 'network_resumed' : 'network_paused')
  }

  const network = nativeAudioRegistry?.downloadNetworkConnected
    ? nativeAudioRegistry.addListener?.('onDownloadNetworkChanged', ({ connected }) =>
        setConnectivity(connected),
      )
    : undefined
  const recoveryStop = nativeAudioRegistry?.syncDownloadActivity
    ? nativeAudioRegistry.addListener?.('onStopRestoredDownload', task.stopRecovery)
    : undefined
  const stopVerification = verifyDownloadedFiles()
  const stopLibraryDownloads = startLibraryDownloads(
    () => useViewPreferences.getState().autoDownloadLibrary,
    store.getState().request,
  )

  function schedule(delay = 0) {
    if (stopped || current) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      void pump().catch(() => {
        diagnostic('downloads', 'schedule_failed')
        schedule(1000)
      })
    }, delay)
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
    for (const [ids, started] of firstTransfers) {
      if (!ids.has(record.trackId)) continue
      diagnostic('performance', 'download_first_transfer', {
        durationMs: performance.now() - started,
        count: ids.size,
      })
      firstTransfers.delete(ids)
    }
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
          (id, workSignal = signal) => mintToken(id, workSignal, () => undefined, 'download'),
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
      let verified: {
        durationMs: number
        checksum: string
        byteSize: number
      }
      if (nativeAudioRegistry?.persistDownload && source.registrySourceId) {
        verified = await nativeAudioRegistry.persistDownload(
          item.id,
          source.registrySourceId,
          fileName,
        )
      } else {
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
        verified = {
          durationMs,
          checksum,
          byteSize: part.size,
        }
        await part.move(destination)
      }
      const { durationMs, checksum, byteSize } = verified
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
      if (store.getState().offline)
        repository.updateDownloadStatus(record.trackId, 'waiting', 'Esperando conexión')
      else if (signal.aborted) repository.updateDownloadStatus(record.trackId, 'queued')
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
      store.getState().refresh('delta')
    }
  }

  async function pump() {
    if (stopped || current || planning || store.getState().offline) return
    const records = store.getState().records
    const pending = records.filter(
      (record) => record.status === 'queued' || record.status === 'waiting',
    )
    const blocked = interrupted || (pending.length > 0 && playbackLoading())
    const deferred = pending
      .filter(
        (record) => record.status === 'waiting' && (retryAt.get(record.trackId) ?? 0) > Date.now(),
      )
      .map((record) => record.trackId)
    let record: DownloadRecord | undefined
    if (nativeAudioRegistry?.planDownload) {
      planning = true
      try {
        configureNativeAudioRegistry()
        const next = await nativeAudioRegistry.planDownload(
          pending.map((item) => item.trackId),
          deferred,
          blocked,
        )
        record = pending.find((item) => item.trackId === next)
      } finally {
        planning = false
      }
      if (stopped || store.getState().offline) return
      if (
        records !== store.getState().records ||
        (!blocked && pending.length && playbackLoading())
      ) {
        schedule()
        return
      }
    } else if (!blocked) {
      record = pending.find((item) => !deferred.includes(item.trackId))
    }
    if (interrupted || !pending.length) return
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
    store.getState().refresh('delta')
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
    if (state.requestedIds !== previous.requestedIds && state.requestedIds.length) {
      interrupted = false
      if (state.requestStarted !== undefined)
        firstTransfers.set(new Set(state.requestedIds), state.requestStarted)
      void task.request(state.requestedIds)
    }
    if (state.records !== previous.records || state.progress !== previous.progress) task.update()
    if (state.records === previous.records) return
    for (const ids of firstTransfers.keys()) {
      if (
        !state.records.some(
          (r) => ids.has(r.trackId) && r.status !== 'ready' && r.status !== 'failed',
        )
      )
        firstTransfers.delete(ids)
    }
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
      store.getState().refresh()
      task.foreground()
      const connected = nativeAudioRegistry?.downloadNetworkConnected?.()
      if (connected != null) setConnectivity(connected)
      interrupted = false
      retryAt.clear()
      schedule()
    }
  })
  schedule()
  return () => {
    stopped = true
    recoveryStop?.remove()
    network?.remove()
    task.dispose()
    stopLibraryDownloads()
    stopVerification()
    clearTimeout(timer)
    current?.controller.abort()
    unsubscribe()
    playback()
    appState.remove()
  }
}
