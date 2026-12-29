import * as ExpoAudio from 'expo-audio'
import { Alert, AppState, Platform } from 'react-native'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { musicalTitle } from '@/api/Catalog/Catalog.Versions'
import { getCachedArtwork } from '@/lib/artworkCache'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { beginWork } from '@/lib/diagnostics/performance'
import { startupOnce } from '@/lib/diagnostics/startup'
import { translateNow } from '@/lib/i18n'
import { type PlayerTrack, type RecentMusicEntry, readTrackItem } from '@/lib/musicData'
import { albumFromSong } from '@/lib/recentMusic'
import {
  flushPlayerProgress,
  getQueueOccurrenceIds,
  occurrenceIndex,
  queueOrder,
  queuePosition,
  setNativeQueueCommandSink,
  usePlayerStore,
} from '@/store/player'
import { acquireDownloadedAudio, useTrackDownloads } from '@/store/trackDownloads'
import type { FileSource, Source } from './playback'
import type { ProgressiveSource } from './progressiveSabr'
import { verifyProgressiveTransport } from './progressiveSabr'
import { describeQueue, getDisplayedQueue } from './queueDiagnostics'
import { initializePlaybackCache } from './sabrAudio'

type State = ReturnType<typeof usePlayerStore.getState>
type Snapshot = {
  revision: number
  sequence: number
  generation: number
  request: number
  occurrenceId: string
  positionMs: number
  durationMs: number
  playing: boolean
  intent: boolean
  interrupted: boolean
  state:
    | 'idle'
    | 'waitingSource'
    | 'loading'
    | 'buffering'
    | 'playing'
    | 'paused'
    | 'ended'
    | 'failed'
  reason: string
  sourceId: string
  sourceKind?: string
  providerId: string
  retainedSourceIds: string[]
  preparedOccurrenceIds: string[]
  order?: string[]
  navigation?: {
    sequence: number
    revision: number
    fromOccurrenceId: string
    result: string
    command: string
    origin: string
    nextOccurrenceId?: string
  }
  starts: {
    generation: number
    occurrenceId: string
    sourceId: string
  }[]
}

type NativeQueue = {
  id: string
  soriEnable(): Promise<string>
  soriApplyQueue(json: string): Promise<string>
  soriSupplySource(
    occurrence: string,
    revision: number,
    request: number,
    json: string,
  ): Promise<'accepted' | 'stale' | 'invalid'>
  soriUpdateSource(occurrence: string, json: string): Promise<void>
  soriOfferPromotion(occurrence: string, generation: number, json: string): Promise<boolean>
  soriSourceFailed(occurrence: string, request: number, sourceId: string): Promise<void>
  soriQueueCommand(json: string): Promise<string>
  soriProgress?(): Promise<string>
  soriSnapshot(): Promise<string>
  soriAcknowledge(through: number): Promise<void>
  soriClose(): Promise<void>
  setActiveForLockScreen(
    active: boolean,
    metadata?: ExpoAudio.AudioMetadata,
    options?: Parameters<ExpoAudio.AudioPlaylist['setActiveForLockScreen']>[2],
  ): void
  addListener(
    event: 'soriQueueUpdate',
    listener: (event: { snapshot: string }) => void,
  ): {
    remove(): void
  }
}

type SourceLease = {
  id: string
  occurrenceId: string
  track: PlayerTrack
  source: Source
  controller?: AbortController
  releaseManaged?: () => void
  pending: boolean
  offeredPromotion?: boolean
  lastBuffer?: string
}

type Job = {
  occurrenceId: string
  controller: AbortController
  current: boolean
  request: number
  background: boolean
  handedOff: boolean
}

type Options = {
  resolve: (
    track: PlayerTrack,
    signal: AbortSignal,
    positionMs?: number,
    prefetch?: boolean,
    audioAttemptId?: number,
  ) => Promise<Source>
  cached: (trackId: string) => FileSource | undefined
  clearCached: (trackId: string, source: FileSource) => void
  setActiveProgressive: (trackId?: string, source?: ProgressiveSource) => void
  extendedReserve?: boolean
}

let nextAudioAttemptId = 0

function streaming(source: Source): source is ProgressiveSource {
  return 'uri' in source
}

function needsSource(snapshot: Snapshot) {
  return (
    snapshot.state === 'waitingSource' &&
    !snapshot.interrupted &&
    (snapshot.intent || snapshot.reason === 'seek')
  )
}

function releaseLease(lease: SourceLease) {
  lease.controller?.abort()
  if (streaming(lease.source)) lease.source.dispose()
  else if ('local' in lease.source) lease.source.release()
  else {
    lease.releaseManaged?.()
    lease.source.release?.()
  }
}

function serializeSource(lease: SourceLease) {
  const { source } = lease
  return JSON.stringify({
    id: lease.id,
    uri: streaming(source) ? source.uri : source.file.uri,
    providerId: source.providerId,
    durationMs: source.durationMs,
    startMs: streaming(source) ? source.startMs : 0,
    bufferedUntilMs: streaming(source) ? source.publishedUntilMs : source.durationMs,
    complete: streaming(source) ? source.complete : true,
    kind: streaming(source) ? 'hls' : 'local' in source ? 'download' : 'file',
    sourceId: streaming(source)
      ? source.sourceId
      : 'registrySourceId' in source
        ? source.registrySourceId
        : undefined,
    manifestId: streaming(source) ? source.manifestId : undefined,
  })
}

export function upcomingNativeOccurrences(
  order: readonly string[],
  current: string,
  repeatMode: State['repeatMode'],
  limit = order.length,
  index = order.indexOf(current),
) {
  if (repeatMode === 'one') return []
  if (index < 0) return []
  const upcoming = order.slice(index + 1, index + 1 + limit)
  return repeatMode === 'all'
    ? [
        ...upcoming,
        ...order.slice(0, Math.min(index, limit - upcoming.length)),
      ]
    : upcoming
}

// Keep at least two future items, with up to fifteen minutes of prepared
// audio and a six-item ceiling to bound storage and network work.
export function nextSourceReserve(
  upcoming: readonly string[],
  duration: (id: string) => number,
  extended: boolean,
) {
  if (!extended) return upcoming.slice(0, 2)
  const ids: string[] = []
  let durationMs = 0
  for (const id of upcoming.slice(0, 6)) {
    ids.push(id)
    durationMs += Math.max(0, duration(id) || 0)
    if (ids.length >= 2 && durationMs >= 15 * 60 * 1000) break
  }
  return ids
}

let diagnosticProjectionPausedUntil = 0
let diagnosticSnapshot:
  | {
      generation: number
      preparedCount: number
      sourceKind?: string
    }
  | undefined
export function getNativeQueueDiagnosticSnapshot() {
  return __DEV__ ? diagnosticSnapshot : undefined
}
export function pauseNativeProjectionForDiagnostics(durationMs: number) {
  if (__DEV__) diagnosticProjectionPausedUntil = Date.now() + durationMs
}

export function startNativePlayback(options: Options) {
  if (Platform.OS !== 'ios' || typeof ExpoAudio.createAudioPlaylist !== 'function') return
  startupOnce('playlist_create_begin')
  const engineStart = performance.now()
  const playlist = ExpoAudio.createAudioPlaylist({
    updateInterval: 250,
  })
  const createMs = performance.now() - engineStart
  startupOnce('playlist_created', {
    createMs,
  })
  const native = playlist as unknown as NativeQueue
  if (typeof native.soriEnable !== 'function') {
    playlist.destroy()
    return
  }

  try {
    startupOnce('registry_begin')
    initializePlaybackCache()
    startupOnce('registry_ready')
  } catch (error) {
    diagnosticFailure('cache', 'initialization_failed', error)
  }
  let stopped = false
  let revision = 0
  let sequence = -1
  let projectedGeneration = -1
  let lastNavigation = 0
  let acknowledgedGeneration = -1
  let snapshot: Snapshot | undefined
  let selected:
    | {
        revision: number
        occurrence: string
      }
    | undefined
  let operations: Promise<unknown> = Promise.resolve()
  let projecting = false
  let pumping = false
  let pumpNeeded = false
  let job: Job | undefined
  let leaseSequence = 0
  let scanNeeded = true
  let downloadingId: string | undefined
  let lockScreenActive = false
  const leases = new Map<string, SourceLease>()
  const failedPrefetch = new Map<string, number>()
  const selectedRecents = new Map<string, RecentMusicEntry>()
  const knownTracks = new Map<string, PlayerTrack>()
  let lastLookupGeneration = -1
  let lastFailureRequest = -1
  let deferredSource:
    | {
        occurrenceId: string
        request: number
        retryAt: number
      }
    | undefined
  let reserveLog = ''
  let recentController: AbortController | undefined

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = operations.then(operation)
    operations = result.catch((error) => {
      if (!stopped)
        diagnosticFailure('queue', 'native_operation_failed', error, {
          playerId: native.id,
          revision,
        })
    })
    return result
  }

  function trackFor(occurrenceId: string) {
    const state = usePlayerStore.getState()
    const index = occurrenceIndex(state.queueOccurrenceIds).get(occurrenceId)
    return index === undefined ? undefined : state.queue[index]
  }

  let orderCache:
    | {
        ids: string[]
        shuffle: State['shuffleOrder']
        ordered: string[]
      }
    | undefined
  function upcomingFor(current: string, scan = false) {
    const state = usePlayerStore.getState()
    const ids = state.queueOccurrenceIds
    if (orderCache?.ids !== ids || orderCache.shuffle !== state.shuffleOrder) {
      const ordered = state.shuffleOrder?.map((i) => ids[i]) ?? ids
      orderCache = {
        ids,
        shuffle: state.shuffleOrder,
        ordered,
      }
    }
    const order = orderCache.ordered
    return upcomingNativeOccurrences(
      order,
      current,
      state.repeatMode,
      scan ? order.length : 6,
      queuePosition(state, occurrenceIndex(ids).get(current) ?? -1),
    )
  }

  function reserve(upcoming: readonly string[]) {
    return nextSourceReserve(
      upcoming,
      (id) => trackFor(id)?.durationMs ?? 0,
      !!options.extendedReserve,
    )
  }

  function createLease(
    occurrenceId: string,
    track: PlayerTrack,
    source: Source,
    controller?: AbortController,
  ) {
    const releaseManaged =
      !streaming(source) && !('local' in source) ? source.retain?.() : undefined
    if (!streaming(source) && !('local' in source) && source.retain && !releaseManaged)
      throw new Error('Archivo de audio no disponible')
    const lease: SourceLease = {
      id: `prepared-${++leaseSequence}`,
      occurrenceId,
      track,
      source,
      controller,
      releaseManaged,
      pending: true,
    }
    leases.set(lease.id, lease)
    return lease
  }

  function dropLease(lease: SourceLease) {
    leases.delete(lease.id)
    try {
      releaseLease(lease)
    } catch (error) {
      diagnosticFailure(
        'queue',
        'source_release_failed',
        error,
        {
          occurrenceId: lease.occurrenceId,
          sourceId: lease.id,
        },
        'warn',
      )
    }
  }

  function collectReleased(next: Snapshot) {
    const retained = new Set(next.retainedSourceIds)
    for (const lease of leases.values()) {
      if (lease.pending || retained.has(lease.id)) continue
      if (
        lease.occurrenceId === next.occurrenceId &&
        (next.reason === 'duration_mismatch' ||
          next.reason === 'engine_failed' ||
          next.reason === 'promotion_failed') &&
        !streaming(lease.source) &&
        !('local' in lease.source)
      )
        options.clearCached(lease.track.id, lease.source)
      dropLease(lease)
    }
  }

  function updateRecents(next: Snapshot) {
    let through = acknowledgedGeneration
    for (const start of next.starts) {
      if (start.generation <= through) continue
      const lease = leases.get(start.sourceId)
      usePlayerStore
        .getState()
        .rememberPlayedOccurrence(
          start.occurrenceId,
          lease?.source.recentAlbum,
          lease?.track,
          selectedRecents.get(start.occurrenceId),
        )
      selectedRecents.delete(start.occurrenceId)
      through = start.generation
    }
    if (through > acknowledgedGeneration) {
      acknowledgedGeneration = through
      void enqueue(() => native.soriAcknowledge(through)).catch(() => undefined)
    }
  }

  function lookupRecent(next: Snapshot) {
    if (!next.playing || lastLookupGeneration === next.generation) return
    lastLookupGeneration = next.generation
    recentController?.abort()
    const lease = leases.get(next.sourceId)
    const track = trackFor(next.occurrenceId)
    if (
      !track ||
      (lease && 'local' in lease.source) ||
      track.albumId ||
      lease?.source.recentAlbum ||
      readTrackItem(track.id)?.album
    )
      return
    const controller = new AbortController()
    recentController = controller
    const playbackId = usePlayerStore.getState().playbackId
    void CatalogService.search(
      `${musicalTitle(track.title)} ${track.artist}`,
      'song',
      controller.signal,
    )
      .then((songs) => {
        if (stopped || controller.signal.aborted) return
        const album = albumFromSong(
          songs.find(
            (song) =>
              (song.id === track.catalogItem?.id || song.id === next.providerId) && song.album,
          ),
        )
        if (album) usePlayerStore.getState().rememberPlayedAlbum(playbackId, album)
      })
      .catch(() => undefined)
  }

  let recoveringOrder = false
  function consume(raw: string, parsed?: Snapshot) {
    if (stopped || (__DEV__ && Date.now() < diagnosticProjectionPausedUntil)) return
    const next = parsed ?? (JSON.parse(raw) as Snapshot)
    if (
      !Number.isFinite(next.sequence) ||
      !Number.isFinite(next.positionMs) ||
      !Number.isFinite(next.durationMs)
    )
      return
    if (
      next.revision !== revision ||
      next.sequence <= sequence ||
      next.generation < projectedGeneration
    )
      return
    let state = usePlayerStore.getState()
    // A compact event can overtake the edit response or be the first event
    // after suspension. Keep the old track map until the full order arrives.
    if (
      next.occurrenceId &&
      !occurrenceIndex(state.queueOccurrenceIds).has(next.occurrenceId) &&
      !next.order
    ) {
      if (!recoveringOrder) {
        recoveringOrder = true
        void enqueue(async () => consume(await native.soriSnapshot()))
          .catch(() => undefined)
          .finally(() => {
            recoveringOrder = false
          })
      }
      return
    }
    sequence = next.sequence
    const previous = snapshot
    snapshot = next
    const navigation = next.navigation
    if (navigation && navigation.sequence > lastNavigation) {
      lastNavigation = navigation.sequence
      if (
        navigation.command === 'next' &&
        navigation.revision === revision &&
        [
          'no_destination',
          'current_missing',
        ].includes(navigation.result)
      ) {
        const queue = describeQueue(state)
        const displayed = getDisplayedQueue()
        const visiblePending = !!displayed?.nextOccurrenceId
        if (
          visiblePending ||
          (queue.occurrenceId === navigation.fromOccurrenceId && queue.nextOccurrenceId)
        ) {
          diagnostic(
            'queue',
            'next_disagreement',
            {
              ...(visiblePending ? displayed : queue),
              snapshotOrigin: visiblePending ? 'displayed' : 'store',
              fromOccurrenceId: navigation.fromOccurrenceId,
              playerId: native.id,
              revision,
              generation: next.generation,
              result: navigation.result,
              commandSequence: navigation.sequence,
              origin: navigation.origin,
            },
            'warn',
          )
        }
      }
    }
    let index = occurrenceIndex(state.queueOccurrenceIds).get(next.occurrenceId) ?? -1
    if (
      index >= 0 &&
      next.state === 'ended' &&
      next.reason === 'queue_end' &&
      (previous?.state !== 'ended' || previous.generation !== next.generation)
    ) {
      const queue = describeQueue({
        ...state,
        trackIndex: index,
      })
      if (queue.nextOccurrenceId) {
        diagnostic(
          'queue',
          'transition_next_disagreement',
          {
            ...queue,
            fromOccurrenceId: next.occurrenceId,
            playerId: native.id,
            revision,
            generation: next.generation,
          },
          'warn',
        )
      }
    }
    const changed = next.generation !== projectedGeneration
    if (changed || next.request !== previous?.request || next.sourceId !== previous?.sourceId)
      scanNeeded = true
    projecting = true
    try {
      if (
        index < 0 &&
        next.occurrenceId &&
        next.order?.includes(next.occurrenceId) &&
        next.order.every((id) => knownTracks.has(id))
      ) {
        const ids = state.shuffleOrder
          ? [
              ...state.queueOccurrenceIds,
              next.occurrenceId,
            ]
          : next.order
        const byId = occurrenceIndex(ids)
        if (
          next.order.length !== ids.length ||
          occurrenceIndex(next.order).size !== ids.length ||
          !next.order.every((id) => byId.has(id))
        )
          return
        const queue = ids
          .map((id) => knownTracks.get(id))
          .filter((track): track is PlayerTrack => track !== undefined)
        usePlayerStore.setState({
          queue,
          queueOccurrenceIds: ids,
          shuffleOrder: state.shuffleOrder ? next.order.map((id) => byId.get(id) as number) : null,
        })
        state = usePlayerStore.getState()
        index = occurrenceIndex(ids).get(next.occurrenceId) ?? -1
      }
      updateRecents(next)
      if (next.playing && selectedRecents.has(next.occurrenceId)) {
        const lease = leases.get(next.sourceId)
        usePlayerStore
          .getState()
          .rememberPlayedOccurrence(
            next.occurrenceId,
            lease?.source.recentAlbum,
            lease?.track,
            selectedRecents.get(next.occurrenceId),
          )
        selectedRecents.delete(next.occurrenceId)
      }
      if (pruneTracks) {
        pruneTracks = false
        const currentIds = occurrenceIndex(state.queueOccurrenceIds)
        for (const id of knownTracks.keys()) {
          if (!currentIds.has(id)) {
            knownTracks.delete(id)
            selectedRecents.delete(id)
          }
        }
      }
      if (index >= 0) {
        const explicit =
          selected?.revision === revision && selected.occurrence === next.occurrenceId
        if (changed) {
          diagnostic('queue', 'native_transition', {
            playerId: native.id,
            playbackId: explicit ? state.playbackId : state.playbackId + 1,
            revision,
            generation: next.generation,
            occurrenceId: next.occurrenceId,
            sourceId: next.sourceId,
            positionMs: next.positionMs,
          })
        }
        const patch = {
          trackIndex: index,
          playbackId: changed && !explicit ? state.playbackId + 1 : state.playbackId,
          playbackProviderId: next.providerId || undefined,
          positionMs: Math.round(next.positionMs),
          durationMs: Math.round(next.durationMs),
          isPlaying: next.playing,
          playRequested: next.intent && !next.interrupted,
          recentEntry: changed && !explicit ? undefined : state.recentEntry,
        }
        if (
          changed ||
          Object.entries(patch).some(([key, value]) => state[key as keyof State] !== value)
        )
          usePlayerStore.setState(patch)
        if (
          (next.reason === 'seek' && previous?.reason !== 'seek') ||
          (next.interrupted && !previous?.interrupted)
        )
          flushPlayerProgress()
      }
      if (changed) {
        projectedGeneration = next.generation
        selected = undefined
      }
      lookupRecent(next)
    } finally {
      projecting = false
    }
    const active = leases.get(next.sourceId)
    if (__DEV__)
      diagnosticSnapshot = {
        generation: next.generation,
        preparedCount: next.preparedOccurrenceIds.length,
        sourceKind:
          next.sourceKind ||
          (active
            ? streaming(active.source)
              ? 'hls'
              : 'local' in active.source
                ? 'download'
                : 'file'
            : undefined),
      }
    if (active && streaming(active.source))
      options.setActiveProgressive(active.track.id, active.source)
    else options.setActiveProgressive()
    collectReleased(next)
    if (next.state === 'failed' && lastFailureRequest !== next.request) {
      lastFailureRequest = next.request
      if (AppState.currentState === 'active')
        Alert.alert(
          translateNow('No se pudo reproducir la canción'),
          translateNow('La fuente de audio no está disponible. Inténtalo de nuevo.'),
        )
    }
    schedulePump()
  }

  let confirmed:
    | (Pick<State, 'queue' | 'queueOccurrenceIds' | 'shuffleOrder'> & {
        revision: number
      })
    | undefined
  let pruneTracks = false
  let pendingSelection:
    | {
        playbackId: number
        intent: boolean
      }
    | undefined

  function applyQueue(state: State, select: boolean) {
    const ids = getQueueOccurrenceIds(state)
    if (ids !== state.queueOccurrenceIds) {
      projecting = true
      usePlayerStore.setState({
        queueOccurrenceIds: ids,
      })
      projecting = false
      state = usePlayerStore.getState()
    }
    select = select || selected !== undefined
    const nextRevision = ++revision
    sequence = -1
    scanNeeded = true
    failedPrefetch.clear()
    deferredSource = undefined
    const occurrence = ids[state.trackIndex]
    if (select) {
      selected = occurrence
        ? {
            revision: nextRevision,
            occurrence,
          }
        : undefined
      if (occurrence && state.recentEntry) selectedRecents.set(occurrence, state.recentEntry)
    }
    if (select) cancelJob()
    const pending = {
      playbackId: state.playbackId,
      intent:
        pendingSelection?.playbackId === state.playbackId
          ? pendingSelection.intent
          : state.playRequested,
    }
    pendingSelection = select && occurrence ? pending : undefined
    const work = beginWork('queue_select', 'selection')
    work.fields.revision = nextRevision
    work.fields.native = true
    work.fields.count = ids.length
    void enqueue(async () => {
      if (stopped || nextRevision !== revision) {
        work.finish('cancelled')
        return
      }
      pendingSelection = undefined
      const base = confirmed
      const reuse =
        typeof native.soriProgress === 'function' &&
        occurrence &&
        base &&
        base.queue === state.queue &&
        base.queueOccurrenceIds === ids &&
        base.shuffleOrder === state.shuffleOrder
      const build = (baseRevision?: number) => {
        const start = performance.now()
        const order = queueOrder(state)
        const description = describeQueue(state)
        const orderedAt = performance.now()
        const entries =
          baseRevision === undefined
            ? order.map((index) => {
                const track = state.queue[index]
                knownTracks.set(ids[index], track)
                const artwork = track.catalogItem?.artworkUri
                return {
                  id: ids[index],
                  trackId: track.id,
                  title: track.title,
                  artist: track.artist,
                  albumTitle: track.albumTitle,
                  durationMs: track.durationMs,
                  artworkUrl: artwork ? (getCachedArtwork(artwork) ?? artwork) : undefined,
                }
              })
            : undefined
        if (entries) pruneTracks = true
        const json = JSON.stringify({
          revision: nextRevision,
          baseRevision,
          entries,
          selected: occurrence,
          select,
          positionMs: state.positionMs,
          intent: pending.intent,
          repeatMode: state.repeatMode,
        })
        work.fields.chars = json.length
        work.fields.cacheHit = !entries
        diagnostic('queue', 'queue_submitted', {
          ...description,
          playerId: native.id,
          playbackId: state.playbackId,
          revision: nextRevision,
          select,
          cacheHit: !entries,
          chars: json.length,
          orderMs: orderedAt - start,
          buildMs: performance.now() - orderedAt,
        })
        return json
      }
      const json = build(reuse ? base.revision : undefined)
      const sent = performance.now()
      let result = await native.soriApplyQueue(json)
      if (result === 'resync' && reuse && nextRevision === revision && !stopped) {
        confirmed = undefined
        result = await native.soriApplyQueue(build())
      }
      if (stopped || nextRevision !== revision) {
        work.finish('cancelled')
        return
      }
      const ack = JSON.parse(result) as Snapshot
      if (ack.revision !== nextRevision) throw Error('Unexpected queue revision')
      confirmed = {
        queue: state.queue,
        queueOccurrenceIds: ids,
        shuffleOrder: state.shuffleOrder,
        revision: nextRevision,
      }
      diagnostic('queue', 'queue_confirmed', {
        revision: nextRevision,
        playbackId: state.playbackId,
        occurrenceId: ack.occurrenceId,
        elapsedMs: performance.now() - sent,
      })
      work.finish('ok')
      if (state.queue.length && !lockScreenActive) {
        native.setActiveForLockScreen(true, undefined, {
          showNextTrack: true,
          showPreviousTrack: true,
          isLiveStream: false,
        })
        lockScreenActive = true
      } else if (!state.queue.length && lockScreenActive) {
        native.setActiveForLockScreen(false)
        lockScreenActive = false
      }
      consume(result, ack)
    }).catch(() => work.finish('error'))
  }

  let commandSequence = 0
  function command(command: string, occurrenceId?: string, positionMs?: number, origin = 'app') {
    const commandId = ++commandSequence
    diagnostic('queue', 'command_requested', {
      ...describeQueue(usePlayerStore.getState()),
      playerId: native.id,
      revision,
      command,
      commandId,
      origin,
      targetMs: positionMs,
    })
    // A toggle before dispatch belongs to the latest selection. Include its
    // intent in the same message so a local file cannot start before pause.
    if (pendingSelection && command === 'toggle') {
      pendingSelection.intent = !pendingSelection.intent
      return Promise.resolve()
    }
    return enqueue(async () => {
      if (stopped) return
      consume(
        await native.soriQueueCommand(
          JSON.stringify({
            command,
            commandId,
            origin,
            occurrenceId,
            positionMs,
          }),
        ),
      )
      if (command === 'seek') flushPlayerProgress()
    }).catch(() => undefined)
  }

  async function supply(lease: SourceLease, current: boolean, request: number) {
    let result: 'accepted' | 'stale' | 'invalid' = 'stale'
    if (
      !stopped &&
      snapshot?.revision === revision &&
      trackFor(lease.occurrenceId) &&
      (!current || (snapshot.occurrenceId === lease.occurrenceId && snapshot.request === request))
    ) {
      result = await native
        .soriSupplySource(
          lease.occurrenceId,
          revision,
          current ? request : -1,
          serializeSource(lease),
        )
        .catch(() => 'stale' as const)
    }
    const accepted = result === 'accepted'
    lease.pending = false
    if (!accepted) {
      if (result === 'invalid' && !streaming(lease.source) && !('local' in lease.source)) {
        options.clearCached(lease.track.id, lease.source)
        failedPrefetch.set(lease.occurrenceId, Date.now() + 15000)
      }
      dropLease(lease)
    } else {
      diagnostic('queue', 'source_prepared', {
        playerId: native.id,
        revision,
        occurrenceId: lease.occurrenceId,
        sourceId: lease.id,
        providerId: lease.source.providerId,
        sourceType: streaming(lease.source)
          ? 'hls'
          : 'local' in lease.source
            ? 'download'
            : 'session_file',
      })
    }
    return accepted
  }

  function cancelJob() {
    if (!job || job.handedOff) return
    const previous = job
    job = undefined
    previous.controller.abort()
  }

  async function prepareRemote(
    occurrenceId: string,
    track: PlayerTrack,
    current: boolean,
    request: number,
    positionMs: number,
  ) {
    const controller = new AbortController()
    const startedAt = performance.now()
    const reason = snapshot?.reason
    const audioAttemptId = ++nextAudioAttemptId
    const attempt = {
      audioAttemptId,
      occurrenceId,
      revision,
      request,
      reason,
      purpose: current ? 'playback' : 'prefetch',
    }
    let stage = 'resolve'
    let outcome = 'superseded'
    const work: Job = {
      occurrenceId,
      controller,
      current,
      request,
      background: AppState.currentState !== 'active',
      handedOff: false,
    }
    job = work
    let source: Source | undefined
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 150000)
    diagnostic('queue', 'source_resolution_started', {
      ...attempt,
      positionMs,
      background: work.background,
    })
    const resuming =
      current &&
      deferredSource?.occurrenceId === occurrenceId &&
      deferredSource.request === request &&
      AppState.currentState === 'active'
    try {
      if (resuming) deferredSource = undefined
      source = await options.resolve(
        track,
        controller.signal,
        current ? positionMs : 0,
        !current,
        audioAttemptId,
      )
      if (!current && streaming(source)) {
        stage = 'prefetch_completion'
        const complete = await source.completed
        source.dispose()
        source = complete?.exists ? options.cached(track.id) : undefined
        if (!source) throw new Error('Precarga incompleta')
      }
      controller.signal.throwIfAborted()
      if (!source || stopped || job !== work) return
      const latest = snapshot
      if (
        !latest ||
        (current &&
          (latest.occurrenceId !== occurrenceId ||
            latest.request !== request ||
            !needsSource(latest))) ||
        (!current && !reserve(upcomingFor(latest.occurrenceId)).includes(occurrenceId))
      )
        return
      const lease = createLease(
        occurrenceId,
        track,
        source,
        streaming(source) ? controller : undefined,
      )
      // The native snapshot may acknowledge the source before supply returns.
      // The lease owns cancellation from this point until it is released.
      work.handedOff = true
      clearTimeout(timeout)
      if (current && deferredSource?.request === request) deferredSource = undefined
      if (current)
        diagnostic('queue', 'source_resolution_ready', {
          ...attempt,
          sourceId: lease.id,
          elapsedMs: performance.now() - startedAt,
        })
      stage = 'native_handoff'
      outcome = (await supply(lease, current, request)) ? 'accepted' : 'rejected'
    } catch (error) {
      outcome = timedOut ? 'timeout' : controller.signal.aborted ? 'cancelled' : 'failed'
      if (
        job === work &&
        snapshot?.revision === revision &&
        (!controller.signal.aborted || timedOut)
      ) {
        diagnosticFailure(
          'queue',
          'source_preparation_failed',
          error,
          {
            ...attempt,
            stage,
            outcome,
            elapsedMs: performance.now() - startedAt,
          },
          'warn',
        )
        if (current && snapshot?.occurrenceId === occurrenceId && snapshot.request === request) {
          if (
            options.extendedReserve &&
            (AppState.currentState !== 'active' || (work.background && !resuming))
          ) {
            deferredSource = {
              occurrenceId,
              request,
              retryAt: AppState.currentState === 'active' ? Date.now() : Date.now() + 30_000,
            }
            diagnostic(
              'queue',
              'source_resolution_deferred',
              {
                occurrenceId,
                request,
                revision,
                appState: AppState.currentState,
              },
              'warn',
            )
          } else {
            void enqueue(() => native.soriSourceFailed(occurrenceId, request, '')).catch(
              () => undefined,
            )
          }
        } else failedPrefetch.set(occurrenceId, Date.now() + 15000)
      }
    } finally {
      clearTimeout(timeout)
      diagnostic('queue', 'source_resolution_finished', {
        ...attempt,
        stage,
        outcome,
        elapsedMs: performance.now() - startedAt,
      })
      if (source && !work.handedOff) {
        if (streaming(source)) source.dispose()
        else if ('local' in source) source.release()
        else source.release?.()
      }
      if (job === work) job = undefined
      scanNeeded = true
      schedulePump()
    }
  }

  async function updateActiveStream(next: Snapshot) {
    const active = leases.get(next.sourceId)
    if (!active || !streaming(active.source)) return
    const source = active.source
    const buffered = `${source.bufferedUntilMs}:${source.complete}`
    if (active.lastBuffer !== buffered) {
      active.lastBuffer = buffered
      await enqueue(() =>
        native.soriUpdateSource(active.occurrenceId, serializeSource(active)),
      ).catch(() => undefined)
    }
    const complete = options.cached(active.track.id)
    if (complete && !active.offeredPromotion) {
      active.offeredPromotion = true
      const lease = createLease(active.occurrenceId, active.track, complete)
      const accepted = await enqueue(() =>
        native.soriOfferPromotion(active.occurrenceId, next.generation, serializeSource(lease)),
      ).catch(() => false)
      lease.pending = false
      if (!accepted) dropLease(lease)
    } else if (
      source.error &&
      !active.offeredPromotion &&
      next.intent &&
      !next.playing &&
      !next.interrupted
    ) {
      await enqueue(() =>
        native.soriSourceFailed(next.occurrenceId, next.request, next.sourceId),
      ).catch(() => undefined)
    }
  }

  async function pump() {
    const next = snapshot
    if (!next || stopped || next.revision !== revision || !next.occurrenceId) return
    const upcoming = upcomingFor(next.occurrenceId)
    const reserved = reserve(upcoming)
    const waiting = needsSource(next)
    if (
      job &&
      (job.current
        ? next.occurrenceId !== job.occurrenceId || next.request !== job.request || !waiting
        : waiting || !reserved.includes(job.occurrenceId))
    )
      cancelJob()

    await updateActiveStream(next)
    if (stopped || snapshot?.revision !== revision || snapshot.request !== next.request) return
    if (waiting !== needsSource(snapshot)) return
    if (waiting && !job) {
      const track = trackFor(next.occurrenceId)
      if (!track) return
      const source = acquireDownloadedAudio(track) ?? options.cached(track.id)
      if (source) {
        diagnostic('audio_cache', 'playback_file_hit', {
          trackId: track.id,
          occurrenceId: next.occurrenceId,
          positionMs: next.positionMs,
          durationMs: source.durationMs,
          providerId: source.providerId,
          local: 'local' in source,
        })
        await supply(createLease(next.occurrenceId, track, source), true, next.request)
      } else if (
        deferredSource?.occurrenceId !== next.occurrenceId ||
        deferredSource.request !== next.request ||
        AppState.currentState === 'active' ||
        deferredSource.retryAt <= Date.now()
      )
        void prepareRemote(next.occurrenceId, track, true, next.request, next.positionMs)
      return
    }
    if (!scanNeeded && (job || !snapshot.intent || snapshot.interrupted || waiting)) return
    const prepared = new Set(snapshot.preparedOccurrenceIds)
    // Files already present can be queued without the network, including beyond the remote reserve.
    if (scanNeeded) {
      scanNeeded = false
      const leased = new Set(Array.from(leases.values(), (lease) => lease.occurrenceId))
      for (const id of upcomingFor(next.occurrenceId, true)) {
        if (stopped || snapshot?.revision !== revision || snapshot.generation !== next.generation)
          break
        if (prepared.has(id) || leased.has(id)) continue
        const track = trackFor(id)
        if (!track) continue
        const source = acquireDownloadedAudio(track) ?? options.cached(track.id)
        if (source && (await supply(createLease(id, track, source), false, -1))) prepared.add(id)
      }
    }
    if (
      stopped ||
      snapshot?.revision !== revision ||
      snapshot.generation !== next.generation ||
      job ||
      !snapshot.intent ||
      snapshot.interrupted ||
      waiting
    )
      return
    const active = leases.get(next.sourceId)
    if (active && streaming(active.source) && !active.source.complete) return
    const readyCount = reserved.filter((id) => prepared.has(id)).length
    const coverageMs = reserved.reduce(
      (total, id) => total + (prepared.has(id) ? (trackFor(id)?.durationMs ?? 0) : 0),
      0,
    )
    const coverage = `${revision}:${next.generation}:${readyCount}:${coverageMs}:${reserved.length}`
    if (coverage !== reserveLog) {
      reserveLog = coverage
      diagnostic('queue', 'reserve_coverage', {
        revision,
        generation: next.generation,
        preparedCount: readyCount,
        coverageMs,
        targetCount: reserved.length,
      })
    }
    // The download publishes its verified file through downloadSubscription.
    const id = reserved.find(
      (id) =>
        !prepared.has(id) &&
        (failedPrefetch.get(id) ?? 0) <= Date.now() &&
        (!downloadingId || trackFor(id)?.id !== downloadingId),
    )
    const track = id ? trackFor(id) : undefined
    if (id && track) void prepareRemote(id, track, false, -1, 0)
  }

  function schedulePump() {
    if (stopped || (__DEV__ && Date.now() < diagnosticProjectionPausedUntil)) return
    if (pumping) {
      pumpNeeded = true
      return
    }
    pumping = true
    void pump()
      .catch((error) =>
        diagnosticFailure('queue', 'source_pump_failed', error, {
          revision,
        }),
      )
      .finally(() => {
        pumping = false
        if (pumpNeeded) {
          pumpNeeded = false
          schedulePump()
        }
      })
  }

  const subscription = native.addListener('soriQueueUpdate', ({ snapshot }) => consume(snapshot))
  const poll = setInterval(() => {
    if (!stopped && !(__DEV__ && Date.now() < diagnosticProjectionPausedUntil))
      void enqueue(async () => {
        consume(await (native.soriProgress?.() ?? native.soriSnapshot()))
        schedulePump()
      }).catch(() => undefined)
  }, 1000)
  const appState = AppState.addEventListener('change', (state) => {
    if (state !== 'active') flushPlayerProgress()
    if (state !== 'active' || stopped) return
    failedPrefetch.clear()
    if (deferredSource)
      diagnostic('queue', 'source_resolution_resumed', {
        occurrenceId: deferredSource.occurrenceId,
        request: deferredSource.request,
      })
    void enqueue(async () => consume(await native.soriSnapshot()))
      .then(async () => {
        const before = snapshot
        if (
          job?.current &&
          job.background &&
          before?.state === 'waitingSource' &&
          before.occurrenceId === job.occurrenceId &&
          before.request === job.request
        ) {
          diagnostic('queue', 'source_resolution_retained', {
            occurrenceId: job.occurrenceId,
            revision: before.revision,
            request: job.request,
            reason: before.reason,
            trigger: 'foreground',
          })
        }
        schedulePump()
        const active = before && leases.get(before.sourceId)
        if (
          before &&
          active &&
          streaming(active.source) &&
          !(await verifyProgressiveTransport(active.source)) &&
          snapshot?.sourceId === before.sourceId &&
          snapshot.request === before.request
        ) {
          diagnostic('queue', 'source_recovery_requested', {
            occurrenceId: before.occurrenceId,
            revision: before.revision,
            request: before.request,
            sourceId: before.sourceId,
            trigger: 'foreground_listener_check_failed',
          })
          await enqueue(() =>
            native.soriSourceFailed(before.occurrenceId, before.request, before.sourceId),
          )
        }
      })
      .catch(() => undefined)
  })
  const downloadSubscription = useTrackDownloads.subscribe((state, previous) => {
    if (state.records !== previous.records) {
      downloadingId = state.records.find((record) => record.status === 'downloading')?.trackId
    }
    if (state.readyRecords !== previous.readyRecords) {
      scanNeeded = true
      schedulePump()
    }
  })
  setNativeQueueCommandSink(command)
  const unsubscribe = usePlayerStore.subscribe((state, previous) => {
    if (projecting || stopped) return
    if (state.recentEntry && state.recentEntry !== previous.recentEntry) {
      const occurrence = state.queueOccurrenceIds[state.trackIndex]
      if (occurrence) selectedRecents.set(occurrence, state.recentEntry)
    }
    const select = state.playbackId !== previous.playbackId
    if (
      select ||
      state.queue !== previous.queue ||
      state.queueOccurrenceIds !== previous.queueOccurrenceIds ||
      state.shuffleOrder !== previous.shuffleOrder ||
      state.repeatMode !== previous.repeatMode
    ) {
      applyQueue(state, select)
    } else if (state.playRequested !== previous.playRequested)
      command(state.playRequested ? 'play' : 'pause')
  })

  void enqueue(async () => {
    const enableStart = performance.now()
    await native.soriEnable()
    const modeStart = performance.now()
    await ExpoAudio.setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    })
    const ready = performance.now()
    diagnostic('playback', 'engine_ready', {
      engine: 'native_queue',
      createMs,
      enableMs: modeStart - enableStart,
      modeMs: ready - modeStart,
      elapsedMs: ready - engineStart,
    })
  }).catch(() => undefined)
  applyQueue(usePlayerStore.getState(), true)
  return () => {
    stopped = true
    diagnosticProjectionPausedUntil = 0
    diagnosticSnapshot = undefined
    setNativeQueueCommandSink()
    unsubscribe()
    downloadSubscription()
    subscription.remove()
    playlist.pause()
    playlist.clearLockScreenControls()
    clearInterval(poll)
    appState.remove()
    recentController?.abort()
    cancelJob()
    options.setActiveProgressive()
    void enqueue(() => native.soriClose())
      .then(() => {
        for (const lease of leases.values()) dropLease(lease)
      })
      .catch(() => undefined)
  }
}
