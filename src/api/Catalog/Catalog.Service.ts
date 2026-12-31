import { fetch as expoFetch } from 'expo/fetch'
import { createMMKV } from 'react-native-mmkv'
import Innertube, {
  Constants,
  GridContinuation,
  MusicPlaylistShelfContinuation,
  MusicShelfContinuation,
  Parser,
  YTNodes,
} from 'youtubei.js/react-native'
import {
  advanceSourceContext,
  attestationExpiresAt,
  type SabrMint,
  type SourcePurpose,
  SourceResolution,
  sourceContextGeneration,
} from '@/lib/audio/sourceResolution'
import { diagnostic, diagnosticFailure, diagnosticsAvailable } from '@/lib/diagnostics'
import { sampleJsDelay } from '@/lib/diagnostics/jsDelay'
import { startupMark } from '@/lib/diagnostics/startup'
import {
  artistCreditNames,
  artistNameKey,
  type MusicReleaseAudience,
  NEW_RELEASE_LIMIT,
  prioritizeReleases,
  releaseMatchesAudience,
} from '@/lib/musicReleaseAudience'
import { queryClient } from '@/lib/qc'
import { albumFromSong } from '@/lib/recentMusic'
import { type Translator, translators } from '@/lib/translations/messages'
import { albumTrackTitle, preferAlbumTrackAudio } from './Catalog.AlbumTracks'
import { registerCatalogParsers } from './Catalog.Parser'
import { PlayerCache } from './Catalog.PlayerCache'
import { readReleaseType, resolveReleaseType } from './Catalog.ReleaseTypes'
import {
  type CatalogArtistReleaseSources,
  type CatalogAudioSource,
  CatalogAudioSourceSchema,
  type CatalogBrowseReference,
  CatalogBrowseReferenceSchema,
  type CatalogDetail,
  CatalogDetailSchema,
  type CatalogItem,
  CatalogItemSchema,
  type CatalogKind,
  CatalogMediaUriSchema,
  CatalogMusicVideoTypeSchema,
  type CatalogPage,
  CatalogPageSchema,
  type CatalogSearchKind,
} from './Catalog.Schemas'
import { musicalTitle, preferredAlbumCandidates } from './Catalog.Versions'
import {
  hasAudioVersion,
  hasVideoSongCredits,
  isMusicVideo,
  isSearchVideoCandidate,
  videoSongQuery,
} from './Catalog.VideoFallback'
import { verificationQueue } from './verificationQueue'

let session: Promise<Innertube> | undefined
let playbackMetadataSession: Promise<Innertube> | undefined
let playbackSessionUsedAt = 0
const playbackSessionListeners = new Set<(elapsedMs: number) => void>()
type TrackInfo = Awaited<ReturnType<Innertube['music']['getInfo']>>
const selectedAudioIds = new Map<string, string>()
const selectedAudioAlbums = new Map<string, CatalogItem>()
const confirmedAudioIds = new Map<string, string[]>()
const RELEASE_CATALOG_STALE_TIME = 15 * 60_000
const verify = verificationQueue(3)

export function albumMetadataKey(id?: string) {
  return [
    'catalog',
    'youtube-music',
    'album-metadata',
    id,
  ] as const
}

export function catalogDetailKey(item: CatalogItem | null) {
  return [
    'catalog',
    'youtube-music',
    'detail-v8',
    item?.kind,
    item?.id,
  ] as const
}

function linkedRecordingVariants(info: TrackInfo, id: string) {
  const wrapper = info.page[1]?.contents_memo
    ?.getType(YTNodes.PlaylistPanelVideoWrapper)
    .find(
      (entry) =>
        entry.primary?.video_id === id ||
        entry.counterpart?.some((variant) => variant?.video_id === id),
    )
  return [
    wrapper?.primary,
    ...(wrapper?.counterpart ?? []),
  ]
}

function linkedRecordingIds(info: TrackInfo, id: string) {
  return [
    ...new Set(
      linkedRecordingVariants(info, id).flatMap((variant) =>
        variant?.video_id && variant.video_id !== id
          ? [
              variant.video_id,
            ]
          : [],
      ),
    ),
  ]
}

function albumFromTrackInfo(info: TrackInfo, id: string): CatalogItem | undefined {
  const memo = info.page[1]?.contents_memo
  const wrapper = memo
    ?.getType(YTNodes.PlaylistPanelVideoWrapper)
    .find(
      (entry) =>
        entry.primary?.video_id === id ||
        entry.counterpart?.some((variant) => variant?.video_id === id),
    )
  const node =
    [
      wrapper?.primary,
      ...(wrapper?.counterpart ?? []),
    ].find((entry) => entry?.video_id === id) ??
    memo?.getType(YTNodes.PlaylistPanelVideo).find((entry) => entry.video_id === id)
  if (!node?.album?.id || !node.album.name) return undefined
  const result = CatalogItemSchema.safeParse({
    provider: 'youtube-music',
    kind: 'album',
    id: node.album.id,
    title: node.album.name,
    subtitle: node.artists?.map((artist) => artist.name).join(', ') || node.author,
    artworkUri: bestArtwork(node.thumbnail),
    year: Number(node.album.year) || undefined,
    artists: node.artists?.flatMap((artist) =>
      artist.channel_id && artist.name
        ? [
            {
              id: artist.channel_id,
              title: artist.name,
            },
          ]
        : [],
    ),
  })
  return result.success ? result.data : undefined
}

function musicVideoType(endpoint?: YTNodes.NavigationEndpoint) {
  const result = CatalogMusicVideoTypeSchema.safeParse(
    endpoint?.payload?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType,
  )
  return result.success ? result.data : undefined
}

function responsiveMusicVideoType(node: YTNodes.MusicResponsiveListItem) {
  const run = node.flex_columns[0]?.title.runs?.[0]
  return (
    musicVideoType(run && 'endpoint' in run ? run.endpoint : undefined) ??
    musicVideoType(node.endpoint) ??
    (node.item_type === 'song' ? 'MUSIC_VIDEO_TYPE_ATV' : undefined)
  )
}

function catalogDiagnosticOperation(resource: URL) {
  const { pathname } = resource
  const api = /^\/youtubei\/v\d+\/([a-z_]{1,48})\/?$/.exec(pathname)
  if (api) return api[1]
  if (pathname.startsWith('/s/player/')) return 'player_script'
  if (pathname === '/sw.js' || pathname === '/sw.js_data') return 'session_bootstrap'
  if (pathname === '/iframe_api') return 'player_discovery'
  if (pathname === '/v1/config') return 'config'
  if (pathname === '/') return 'homepage'
  if (pathname === '/watch') return 'watch'
  if (pathname === '/generate_204') return 'connectivity_probe'
  return 'unclassified_path'
}

let nextCatalogSessionId = 0
let nextCatalogRequestId = 0
const catalogSessionIds = new WeakMap<Innertube, number>()
const failedCatalogRequests = new WeakMap<Error, number>()

async function catalogFetch(
  input: Parameters<typeof fetch>[0],
  init: Parameters<typeof fetch>[1],
  catalogSessionId: number,
  recordPlayerBody: (finishedAt: number) => void,
  recordConfigStatus: (status: number) => void,
) {
  const controller = new AbortController()
  const upstream = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  const abort = () => controller.abort()
  if (upstream?.aborted) abort()
  upstream?.addEventListener('abort', abort, {
    once: true,
  })
  const resource = new URL(input instanceof Request ? input.url : String(input))
  const operation = catalogDiagnosticOperation(resource)
  const catalogRequestId = ++nextCatalogRequestId
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    abort()
  }, 15000)
  const started = Date.now()
  const startupRequest = [
    'session_bootstrap',
    'config',
    'player_discovery',
    'player_script',
  ].includes(operation)
  if (startupRequest)
    startupMark('request_begin', {
      operation,
      catalogSessionId,
      catalogRequestId,
    })
  try {
    const response = await fetch(input, {
      ...init,
      signal: controller.signal,
    })
    if (startupRequest)
      startupMark('response_received', {
        operation,
        catalogSessionId,
        catalogRequestId,
        status: response.status,
      })
    if (operation === 'config') recordConfigStatus(response.status)
    diagnostic(
      'catalog',
      'http_response',
      {
        status: response.status,
        operation,
        method,
        catalogSessionId,
        catalogRequestId,
        elapsedMs: Date.now() - started,
      },
      response.ok || (operation === 'config' && response.status === 400) ? 'info' : 'warn',
    )
    if (operation === 'player_script' && response.ok && diagnosticsAvailable) {
      const readText = response.text.bind(response)
      response.text = async () => {
        const readStartedAt = performance.now()
        const body = await readText()
        const finishedAt = performance.now()
        recordPlayerBody(finishedAt)
        diagnostic('catalog', 'session_body_read', {
          catalogSessionId,
          catalogRequestId,
          operation,
          elapsedMs: finishedAt - readStartedAt,
        })
        return body
      }
    }
    if ((operation === 'config' || operation === 'browse') && diagnosticsAvailable) {
      const headersAt = performance.now()
      const readBody = async <T>(read: () => Promise<T>, reader: 'json' | 'text') => {
        const readStartedAt = performance.now()
        const fields = {
          catalogRequestId,
          catalogSessionId,
          operation,
          reader,
          status: response.status,
          beforeBodyMs: readStartedAt - headersAt,
        }
        try {
          const body = await read()
          diagnostic('catalog', 'http_body_read', {
            ...fields,
            elapsedMs: performance.now() - readStartedAt,
            configAvailable:
              operation === 'config' && reader === 'json'
                ? !!(body && typeof body === 'object' && 'configData' in body && body.configData)
                : undefined,
          })
          return body
        } catch (error) {
          if (error instanceof Error) failedCatalogRequests.set(error, catalogRequestId)
          diagnosticFailure(
            'catalog',
            'http_body_failed',
            error,
            {
              ...fields,
              elapsedMs: performance.now() - readStartedAt,
            },
            'warn',
          )
          throw error
        }
      }
      if (operation === 'config' || response.ok) {
        const readJson = response.json.bind(response)
        response.json = () => readBody(readJson, 'json')
      } else {
        const readText = response.text.bind(response)
        response.text = () => readBody(readText, 'text')
      }
    }
    return response
  } catch (error) {
    if (error instanceof Error) failedCatalogRequests.set(error, catalogRequestId)
    if (upstream?.aborted && !timedOut)
      diagnostic('catalog', 'http_cancelled', {
        operation,
        catalogSessionId,
        catalogRequestId,
        elapsedMs: Date.now() - started,
      })
    else
      diagnosticFailure(
        'catalog',
        'http_error',
        error,
        {
          operation,
          method,
          catalogSessionId,
          catalogRequestId,
          stage: 'response_headers',
          timedOut,
          elapsedMs: Date.now() - started,
        },
        'warn',
      )
    throw error
  } finally {
    clearTimeout(timeout)
    upstream?.removeEventListener('abort', abort)
  }
}

let playerStorage: ReturnType<typeof createMMKV> | undefined
function getPlayerStorage() {
  playerStorage ??= createMMKV({
    id: 'sori-player-cache-v1',
  })
  return playerStorage
}

async function createSession(retrievePlayer: boolean) {
  const cache = retrievePlayer ? new PlayerCache(getPlayerStorage) : undefined
  const catalogSessionId = ++nextCatalogSessionId
  const startedAt = performance.now()
  let playerBodyFinishedAt: number | undefined
  let jsDelayBeforeBodyMs: number | undefined
  let configStatus: number | undefined
  diagnostic('catalog', 'session_created', {
    catalogSessionId,
    playback: retrievePlayer,
  })
  registerCatalogParsers()
  let stopJsSampling = retrievePlayer ? sampleJsDelay() : undefined
  // Per-session measurements populated by the Bun patch, never shared across requests.
  const timings =
    retrievePlayer && diagnosticsAvailable
      ? ({
          start: startedAt,
        } as Record<string, number>)
      : undefined
  const playerMetrics = () =>
    timings && {
      ...cache?.metrics(),
      playerCacheHit: timings.cacheHit === undefined ? undefined : timings.cacheHit === 1,
      playerCacheLookupMs: timings.lookupMs,
      configMs: timings.configMs,
      discoveryMs: timings.discoveryMs,
      downloadMs: timings.downloadMs,
      analyzerMs: timings.analyzerMs,
      extractorMs: timings.extractorMs,
      buildMs: timings.buildMs,
      analysisMs: timings.analysisMs,
      constructMs: timings.constructMs,
      playerMs: timings.playerMs,
    }
  const created = await Innertube.create({
    lang: 'es',
    location: 'MX',
    device_category: 'mobile',
    retrieve_player: retrievePlayer,
    cache,
    enable_session_cache: false,
    fail_fast: true,
    fetch: Object.assign(
      (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
        catalogFetch(
          input,
          init,
          catalogSessionId,
          (finishedAt) => {
            playerBodyFinishedAt = finishedAt
            if (stopJsSampling) {
              jsDelayBeforeBodyMs = stopJsSampling()
              stopJsSampling = sampleJsDelay()
            }
          },
          (status) => {
            configStatus = status
          },
        ),
      {
        soriPlayerTimings: timings,
      },
    ),
  }).catch((error: unknown) => {
    diagnosticFailure(
      'catalog',
      'session_failed',
      error,
      {
        catalogSessionId,
        playback: retrievePlayer,
        configStatus,
        elapsedMs: performance.now() - startedAt,
        jsDelayBeforeBodyMs,
        jsDelayMs: stopJsSampling?.(),
        ...playerMetrics(),
      },
      'warn',
    )
    throw error
  })
  const finishedAt = performance.now()
  if (retrievePlayer)
    startupMark('session_prepared', {
      catalogSessionId,
    })
  const jsDelayMs = stopJsSampling?.()
  catalogSessionIds.set(created, catalogSessionId)
  diagnostic('catalog', 'session_ready', {
    catalogSessionId,
    playback: retrievePlayer,
    configStatus,
    elapsedMs: finishedAt - startedAt,
    ...playerMetrics(),
    jsDelayBeforeBodyMs,
    jsDelayMs,
    afterBodyReadMs:
      playerBodyFinishedAt === undefined ? undefined : finishedAt - playerBodyFinishedAt,
  })
  if (retrievePlayer)
    for (const listener of playbackSessionListeners) listener(finishedAt - startedAt)
  return created
}

let nextCatalogOperationId = 0

async function measureCatalogPage<
  T extends
    | {
        items: readonly unknown[]
      }
    | {
        tracks: readonly unknown[]
      }
    | readonly unknown[],
>(
  operation: string,
  signal: AbortSignal | undefined,
  load: (linkSession: (session: Innertube) => void) => Promise<T>,
  continuation = false,
) {
  const catalogOperationId = ++nextCatalogOperationId
  const startedAt = performance.now()
  const fields = {
    catalogOperationId,
    operation,
    continuation,
  }
  let catalogSessionId: number | undefined
  diagnostic('catalog', 'operation_started', fields)
  try {
    const result = await load((catalog) => {
      catalogSessionId = catalogSessionIds.get(catalog)
    })
    const itemCount =
      'items' in result
        ? result.items.length
        : 'tracks' in result
          ? result.tracks.length
          : result.length
    diagnostic('catalog', 'operation_finished', {
      ...fields,
      catalogSessionId,
      outcome: itemCount ? 'ready' : 'empty',
      itemCount,
      elapsedMs: performance.now() - startedAt,
    })
    return result
  } catch (error) {
    diagnosticFailure(
      'catalog',
      'operation_finished',
      error,
      {
        ...fields,
        catalogSessionId,
        catalogRequestId: error instanceof Error ? failedCatalogRequests.get(error) : undefined,
        outcome: signal?.aborted ? 'cancelled' : 'failed',
        elapsedMs: performance.now() - startedAt,
      },
      signal?.aborted ? 'info' : 'warn',
    )
    throw error
  }
}

function getSession(retrievePlayer = false) {
  if (retrievePlayer) {
    if (Date.now() - playbackSessionUsedAt > 30 * 60 * 1000) playbackMetadataSession = undefined
    playbackSessionUsedAt = Date.now()
    if (!playbackMetadataSession) {
      const request = createSession(true).catch((error: unknown) => {
        if (playbackMetadataSession === request) playbackMetadataSession = undefined
        throw error
      })
      playbackMetadataSession = request
    }
    return playbackMetadataSession
  }
  if (!session) {
    const request = createSession(false).catch((error: unknown) => {
      if (session === request) session = undefined
      throw error
    })
    session = request
  }
  return session
}

function bestArtwork(
  thumbnails: readonly {
    url: string
    width: number
    height: number
  }[],
) {
  return thumbnails.reduce<(typeof thumbnails)[number] | undefined>(
    (best, item) => (!best || item.width * item.height > best.width * best.height ? item : best),
    undefined,
  )?.url
}

function headerArtwork(header: unknown) {
  if (header instanceof YTNodes.MusicDetailHeader) return bestArtwork(header.thumbnails)
  if (header instanceof YTNodes.MusicVisualHeader) return bestArtwork(header.thumbnail)
  if (
    header instanceof YTNodes.MusicResponsiveHeader ||
    header instanceof YTNodes.MusicImmersiveHeader
  )
    return bestArtwork(header.thumbnail?.contents ?? [])
}

function textMetadata(text?: string) {
  return text
    ?.split(/\s*[•·]\s*/)
    .filter(
      (part) =>
        part &&
        !/^(?:canción|song|álbum|album|single|sencillo|ep|artista|artist|lista(?: de reproducción)?|playlist|\d+(?::\d+)+|\d{4})$/i.test(
          part,
        ),
    )
    .join(' · ')
}

function cardItem(
  node: YTNodes.MusicCardShelf,
  includeMusicVideos = false,
): CatalogItem | undefined {
  const endpoint = node.on_tap.payload
  const type = musicVideoType(node.on_tap)
  const pageType =
    endpoint.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType
  const kind =
    pageType === 'MUSIC_PAGE_TYPE_ARTIST'
      ? 'artist'
      : pageType === 'MUSIC_PAGE_TYPE_ALBUM'
        ? 'album'
        : pageType === 'MUSIC_PAGE_TYPE_PLAYLIST'
          ? 'playlist'
          : /^(canción|song)\b/i.test(node.subtitle.toString())
            ? 'song'
            : includeMusicVideos &&
                endpoint.videoId &&
                (type === 'MUSIC_VIDEO_TYPE_OMV' || type === 'MUSIC_VIDEO_TYPE_UGC')
              ? 'song'
              : undefined
  const subtitle = node.subtitle.toString()
  const artists = node.subtitle.runs?.flatMap((run) => {
    const id = 'endpoint' in run ? run.endpoint?.payload?.browseId : undefined
    return typeof id === 'string' && id.startsWith('UC')
      ? [
          {
            id,
            title: run.text,
          },
        ]
      : []
  })
  const result = CatalogItemSchema.safeParse({
    provider: 'youtube-music',
    kind,
    id: endpoint.browseId ?? endpoint.videoId,
    musicVideoType: type,
    title: node.title.toString(),
    subtitle: textMetadata(subtitle) || (kind === 'artist' ? 'Artista' : undefined),
    year: Number(subtitle.match(/\b(?:19|20)\d{2}\b/)?.[0]) || undefined,
    releaseType: kind === 'album' ? readReleaseType(subtitle) : undefined,
    artists,
    artworkUri: bestArtwork(node.thumbnail?.contents ?? []),
  })
  return result.success ? result.data : undefined
}

function videoCredits(node: YTNodes.MusicResponsiveListItem) {
  return (
    node.flex_columns.at(1)?.title.runs?.flatMap((run) => {
      const id = 'endpoint' in run ? run.endpoint?.payload?.browseId : undefined
      return typeof id === 'string' && id.startsWith('UC')
        ? [
            {
              id,
              title: run.text,
            },
          ]
        : []
    }) ?? []
  )
}

function normalize(
  node: unknown,
  album?: CatalogItem,
  includeMusicVideos = false,
): CatalogItem | undefined {
  if (node instanceof YTNodes.MusicResponsiveListItem) {
    if (
      node.endpoint?.payload?.browseEndpointContextSupportedConfigs
        ?.browseEndpointContextMusicConfig?.pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL'
    )
      return undefined
    // Album shelves can label their musical tracks as video internally.
    const type = responsiveMusicVideoType(node)
    const albumAudioEndpoint =
      album &&
      [
        node.endpoint,
        node.overlay?.content?.endpoint,
      ].find(
        (endpoint) =>
          endpoint?.payload?.videoId && musicVideoType(endpoint) === 'MUSIC_VIDEO_TYPE_ATV',
      )
    const musicalVideo =
      includeMusicVideos &&
      node.item_type === 'video' &&
      (type === 'MUSIC_VIDEO_TYPE_OMV' || type === 'MUSIC_VIDEO_TYPE_UGC')
    const kind = (album || musicalVideo) && node.item_type === 'video' ? 'song' : node.item_type
    const credits = musicalVideo ? videoCredits(node) : []
    const result = CatalogItemSchema.safeParse({
      provider: 'youtube-music',
      kind,
      id: albumAudioEndpoint?.payload.videoId ?? node.id,
      musicVideoType: albumAudioEndpoint ? 'MUSIC_VIDEO_TYPE_ATV' : type,
      equivalentSongIds:
        albumAudioEndpoint && node.id && node.id !== albumAudioEndpoint.payload.videoId
          ? [
              node.id,
            ]
          : undefined,
      title: node.title ?? node.name,
      subtitle:
        credits.map((artist) => artist.title).join(', ') ||
        node.artists?.map((artist) => artist.name).join(', ') ||
        node.authors?.map((artist) => artist.name).join(', ') ||
        (kind === 'album' ? textMetadata(node.flex_columns.at(1)?.title.toString()) : undefined) ||
        node.author?.name ||
        album?.subtitle ||
        textMetadata(node.flex_columns.at(1)?.title.toString()) ||
        (kind === 'artist' ? 'Artista' : undefined),
      year: Number(node.year) || undefined,
      releaseType:
        kind === 'album' ? readReleaseType(node.flex_columns.at(1)?.title.toString()) : undefined,
      artworkUri: bestArtwork(node.thumbnails) ?? album?.artworkUri,
      durationMs: node.duration && Math.round(node.duration.seconds * 1000),
      artists: credits.length
        ? credits
        : (
            node.artists ??
            node.authors ??
            (node.author
              ? [
                  node.author,
                ]
              : undefined)
          )?.flatMap((artist) =>
            artist.channel_id && artist.name
              ? [
                  {
                    id: artist.channel_id,
                    title: artist.name,
                  },
                ]
              : [],
          ),
      album:
        node.album?.id && node.album.name
          ? {
              id: node.album.id,
              title: node.album.name,
            }
          : album
            ? {
                id: album.id,
                title: album.title,
              }
            : undefined,
    })
    return result.success ? result.data : undefined
  }

  if (node instanceof YTNodes.MusicTwoRowItem) {
    const type = musicVideoType(node.endpoint)
    const musicalVideo =
      includeMusicVideos &&
      node.item_type === 'video' &&
      (type === 'MUSIC_VIDEO_TYPE_OMV' || type === 'MUSIC_VIDEO_TYPE_UGC')
    const result = CatalogItemSchema.safeParse({
      provider: 'youtube-music',
      kind: musicalVideo ? 'song' : node.item_type,
      id: node.id,
      musicVideoType: type,
      title: node.title.toString(),
      subtitle:
        node.artists?.map((artist) => artist.name).join(', ') ||
        node.author?.name ||
        textMetadata(node.subtitle.toString()),
      year: Number(node.year) || undefined,
      releaseType:
        node.item_type === 'album' ? readReleaseType(node.subtitle.toString()) : undefined,
      artworkUri: bestArtwork(node.thumbnail),
      artists: node.artists?.flatMap((artist) =>
        artist.channel_id && artist.name
          ? [
              {
                id: artist.channel_id,
                title: artist.name,
              },
            ]
          : [],
      ),
    })
    return result.success ? result.data : undefined
  }
}

function normalizeItems(
  nodes: readonly unknown[],
  kind?: CatalogKind,
  album?: CatalogItem,
  includeMusicVideos = false,
) {
  const items: CatalogItem[] = []
  for (const node of nodes) {
    const item = normalize(node, album, includeMusicVideos)
    if (item && (!kind || item.kind === kind)) items.push(item)
  }
  return items
}

function sabrAudioFormats(track: TrackInfo) {
  return (track.streaming_data?.adaptive_formats ?? []).filter(
    (format) =>
      format.has_audio &&
      !format.has_video &&
      format.mime_type.startsWith('audio/mp4') &&
      !format.drm_families?.length &&
      !format.fair_play_key_uri &&
      !format.drm_track_type,
  )
}

function canStartSabr(track: TrackInfo) {
  return (
    track.playability_status?.status === 'OK' &&
    track.playability_status.audio_only_playability?.audio_only_availability ===
      'FEATURE_AVAILABILITY_ALLOWED' &&
    !!track.streaming_data?.server_abr_streaming_url &&
    !!track.player_config?.media_common_config.media_ustreamer_request_config
      ?.video_playback_ustreamer_config &&
    sabrAudioFormats(track).length > 0
  )
}

async function preferredSabrTrack(
  catalog: Innertube,
  originalId: string,
  metadata: CatalogItem,
  signal: AbortSignal,
) {
  const pinned = selectedAudioIds.get(originalId)
  if (pinned)
    return {
      id: pinned,
      info: await catalog.music.getInfo(pinned),
    }

  const original = await catalog.music.getInfo(originalId)
  signal.throwIfAborted()
  const linkedIds = linkedRecordingIds(original, originalId)
  if (linkedIds.length) confirmedAudioIds.set(originalId, linkedIds)
  const originalAlbum = albumFromTrackInfo(original, originalId)
  if (originalAlbum) selectedAudioAlbums.set(originalId, originalAlbum)
  const result = {
    id: originalId,
    info: original,
  }
  const memo = original.page[1]?.contents_memo
  const linked = memo
    ?.getType(YTNodes.PlaylistPanelVideoWrapper)
    .find(
      (entry) =>
        entry.primary?.video_id === originalId ||
        entry.counterpart?.some((variant) => variant?.video_id === originalId),
    )
  const variants = linked
    ? [
        linked.primary,
        ...(linked.counterpart ?? []),
      ]
    : []
  const current =
    variants.find((variant) => variant?.video_id === originalId) ??
    memo?.getType(YTNodes.PlaylistPanelVideo).find((entry) => entry.video_id === originalId)
  const type =
    musicVideoType(current?.endpoint) ??
    (original.current_video_endpoint?.payload.videoId === originalId
      ? musicVideoType(original.current_video_endpoint)
      : undefined) ??
    metadata.musicVideoType
  async function tryCandidate(id: string) {
    try {
      const info = await catalog.music.getInfo(id)
      signal.throwIfAborted()
      if ((!info.basic_info.id || info.basic_info.id === id) && canStartSabr(info))
        return {
          id,
          info,
        }
    } catch {
      signal.throwIfAborted()
    }
  }

  if (type === 'MUSIC_VIDEO_TYPE_ATV') {
    if (canStartSabr(original)) return result
    const video = variants.find((variant) => {
      const variantType = musicVideoType(variant?.endpoint)
      return (
        variant?.video_id !== originalId &&
        (variantType === 'MUSIC_VIDEO_TYPE_OMV' || variantType === 'MUSIC_VIDEO_TYPE_UGC')
      )
    })
    if (video?.video_id) return (await tryCandidate(video.video_id)) ?? result
    return result
  }

  const counterpart = variants.find(
    (variant) =>
      variant?.video_id &&
      variant.video_id !== originalId &&
      musicVideoType(variant.endpoint) === 'MUSIC_VIDEO_TYPE_ATV',
  )
  if (counterpart?.video_id) {
    const audio = await tryCandidate(counterpart.video_id)
    if (audio) return audio
  }

  // A provider-linked counterpart is authoritative. Search is a fallback for older
  // catalog entries and videos whose watch response has no linked musical track.
  const source: CatalogItem = {
    ...metadata,
    musicVideoType: type,
    durationMs: original.basic_info.duration
      ? Math.round(original.basic_info.duration * 1000)
      : metadata.durationMs,
  }
  const artist = source.artists?.map((entry) => entry.title).join(' ') || source.subtitle
  const title = musicalTitle(source.title)
  if (!artist || !title) return result
  const query = `${title} ${artist}`
  try {
    const songs = await CatalogService.search(query, 'song', signal)
    const originalSong = songs.find((song) => song.id === originalId)
    const searchAlbum = albumFromSong(originalSong)
    if (searchAlbum) selectedAudioAlbums.set(originalId, searchAlbum)
    if (originalSong?.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV') return result
    if (!source.musicVideoType) {
      // Legacy records may omit the type. Confirm that the original is a video
      // before using a title/artist/duration match from another release.
      try {
        const videos = await catalog.music.search(query, {
          type: 'video',
        })
        signal.throwIfAborted()
        const video = videos.contents
          ?.flatMap((section) => (section instanceof YTNodes.MusicShelf ? section.contents : []))
          .find(
            (entry): entry is YTNodes.MusicResponsiveListItem =>
              entry instanceof YTNodes.MusicResponsiveListItem && entry.id === originalId,
          )
        if (video) source.musicVideoType = responsiveMusicVideoType(video)
      } catch {
        signal.throwIfAborted()
      }
    }
    const candidates = preferredAlbumCandidates(source, songs)
    for (const candidate of candidates.slice(0, 2)) {
      const audio = await tryCandidate(candidate.id)
      if (audio) {
        const album = albumFromSong(candidate)
        if (album) selectedAudioAlbums.set(originalId, album)
        return audio
      }
    }
  } catch {
    signal.throwIfAborted()
  }
  return result
}

function continuationToken(nodes: readonly unknown[], fallback?: string | null) {
  const item = nodes.find(
    (node): node is YTNodes.ContinuationItem => node instanceof YTNodes.ContinuationItem,
  )
  const token = item?.endpoint.payload.token
  return fallback || (typeof token === 'string' ? token : undefined)
}

function artistMetadata(entry: CatalogItem, artist: CatalogItem): CatalogItem {
  return {
    ...entry,
    subtitle: entry.subtitle || artist.title,
    artists: entry.artists?.length
      ? entry.artists
      : [
          {
            id: artist.id,
            title: artist.title,
          },
        ],
  }
}

function recentArtistReleases({ item: artist, items }: CatalogDetail): CatalogItem[] {
  return items
    .filter((item) => item.kind === 'album')
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
    .slice(0, 2)
    .map((item) => ({
      ...item,
      artists: [
        {
          id: artist.id,
          title: artist.title,
        },
        ...(item.artists ?? []).filter((credit) => credit.id !== artist.id),
      ],
    }))
}

function browsePage(page: ReturnType<typeof Parser.parseResponse>, kind: 'song' | 'album') {
  const shelf =
    kind === 'song'
      ? page.contents_memo?.getType(YTNodes.MusicPlaylistShelf)?.[0]
      : page.contents_memo?.getType(YTNodes.Grid)?.[0]
  const continuation = page.continuation_contents
  const continued =
    continuation instanceof MusicPlaylistShelfContinuation ||
    continuation instanceof GridContinuation
      ? continuation
      : undefined
  const appendActions = page.on_response_received_actions?.filterType(
    YTNodes.AppendContinuationItemsAction,
  )
  if (!continued && !shelf && !appendActions?.length)
    throw new Error('El proveedor no devolvió la página de la colección')
  const appended = appendActions?.flatMap((action) => action.contents ?? [])
  const nodes = continued?.contents ?? shelf?.contents ?? appended ?? []
  return {
    items: normalizeItems(nodes, kind),
    cursor: continuationToken(nodes, continued?.continuation ?? shelf?.continuation),
  }
}

async function verifyAudioAccess(uri: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, {
    once: true,
  })
  const timeout = setTimeout(abort, 15000)
  try {
    const response = await expoFetch(uri, {
      headers: {
        ...Constants.STREAM_HEADERS,
        Range: 'bytes=0-1',
      },
      credentials: 'omit',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(`El servidor de audio rechazó la URL (HTTP ${response.status})`)
    }
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim()
    if (contentType !== 'audio/mp4' && contentType !== 'application/octet-stream') {
      throw new Error('El servidor no devolvió audio AAC/MP4')
    }
  } finally {
    // Only inspect the response headers, even if the server ignores Range.
    clearTimeout(timeout)
    signal?.removeEventListener('abort', abort)
    controller.abort()
  }
  signal?.throwIfAborted()
}

const preparedSabr = new SourceResolution<
  Awaited<ReturnType<typeof CatalogService.resolveSabrDescriptor>>
>()

async function readAlbumMetadata(catalog: Innertube, item: CatalogItem, signal?: AbortSignal) {
  const album = await catalog.music.getAlbum(item.id).catch((error: unknown) => {
    signal?.throwIfAborted()
    const requestId = error instanceof Error ? failedCatalogRequests.get(error) : undefined
    diagnosticFailure(
      'catalog',
      'album_detail_failed',
      error,
      {
        catalogSessionId: catalogSessionIds.get(catalog),
        catalogRequestId: requestId,
        stage: requestId === undefined ? 'browse_result' : 'browse_request',
        missingContents:
          error instanceof Error && error.message === 'No contents found in the response',
      },
      'info',
    )
    throw error
  })
  signal?.throwIfAborted()
  const header = album.header
  const subtitle = header?.subtitle?.toString()
  const credits =
    header instanceof YTNodes.MusicResponsiveHeader
      ? header.strapline_text_one?.runs?.flatMap((run) => {
          const id = 'endpoint' in run ? run.endpoint?.payload?.browseId : undefined
          return typeof id === 'string' && id.startsWith('UC')
            ? [
                {
                  id,
                  title: run.text,
                },
              ]
            : []
        })
      : header instanceof YTNodes.MusicDetailHeader && header.author?.channel_id
        ? [
            {
              id: header.author.channel_id,
              title: header.author.name,
            },
          ]
        : undefined
  const detail: CatalogItem = {
    ...item,
    subtitle: credits?.length ? credits.map((credit) => credit.title).join(', ') : item.subtitle,
    artists: credits?.length ? credits : item.artists,
    title: header?.title?.toString() || item.title,
    artworkUri: headerArtwork(header) ?? item.artworkUri,
    year:
      Number(
        (header instanceof YTNodes.MusicDetailHeader ? header.year : subtitle)?.match(
          /\b(?:19|20)\d{2}\b/,
        )?.[0],
      ) || item.year,
  }
  const items = normalizeItems(album.contents, 'song', detail)
  detail.releaseType = resolveReleaseType(subtitle, item.releaseType, items.length)
  return {
    item: detail,
    items,
  }
}

async function preferAlbumAudio(tracks: CatalogItem[], album: CatalogItem, signal?: AbortSignal) {
  if (!tracks.some(isMusicVideo)) return tracks

  async function findSongs(query: string) {
    try {
      return await CatalogService.search(query, 'song', signal)
    } catch (error) {
      signal?.throwIfAborted()
      diagnosticFailure('catalog', 'album_audio_lookup_failed', error)
      return []
    }
  }

  async function findLinkedAudio(track: CatalogItem) {
    try {
      const catalog = await getSession()
      signal?.throwIfAborted()
      const info = await catalog.music.getInfo(track.id)
      signal?.throwIfAborted()
      const audio = linkedRecordingVariants(info, track.id).find(
        (variant) =>
          variant?.video_id && musicVideoType(variant.endpoint) === 'MUSIC_VIDEO_TYPE_ATV',
      )
      if (!audio) return track
      const candidate = CatalogItemSchema.safeParse({
        ...track,
        id: audio.video_id,
        title: audio.title.toString() || track.title,
        artworkUri: bestArtwork(audio.thumbnail) ?? track.artworkUri,
        durationMs: audio.duration?.seconds
          ? Math.round(audio.duration.seconds * 1000)
          : track.durationMs,
        musicVideoType: 'MUSIC_VIDEO_TYPE_ATV',
        equivalentSongIds: [
          track.id,
        ],
      })
      return candidate.success
        ? preferAlbumTrackAudio(track, [
            candidate.data,
          ])
        : track
    } catch (error) {
      signal?.throwIfAborted()
      diagnosticFailure('catalog', 'album_linked_audio_lookup_failed', error)
      return track
    }
  }

  const albumMatches = await findSongs(`${album.title} ${album.subtitle ?? ''}`)
  const preferred = tracks.map((track) => preferAlbumTrackAudio(track, albumMatches))
  function publish() {
    signal?.throwIfAborted()
    queryClient.setQueryData(albumMetadataKey(album.id), {
      item: album,
      items: [
        ...preferred,
      ],
    })
  }
  if (preferred.some((track, i) => track !== tracks[i])) publish()
  const pending = preferred.flatMap((track, index) =>
    isMusicVideo(track)
      ? [
          index,
        ]
      : [],
  )
  for (let start = 0; start < pending.length; start += 3) {
    signal?.throwIfAborted()
    await Promise.all(
      pending.slice(start, start + 3).map(async (index) => {
        const track = preferred[index]
        const candidates = await findSongs(
          videoSongQuery({
            ...track,
            title: albumTrackTitle(track),
          }),
        )
        const matched = preferAlbumTrackAudio(track, candidates)
        preferred[index] = matched === track ? await findLinkedAudio(track) : matched
      }),
    )
    publish()
  }
  return preferred
}

export class CatalogService {
  static subscribeToPlaybackSessionReady(listener: (elapsedMs: number) => void) {
    playbackSessionListeners.add(listener)
    return () => {
      playbackSessionListeners.delete(listener)
    }
  }

  static async preparePlaybackSession() {
    await getSession(true)
  }

  static resetPlaybackSession(trackId?: string) {
    diagnostic('catalog', 'session_reset', {
      providerId: trackId,
    })
    advanceSourceContext()
    preparedSabr.invalidate()
    playbackMetadataSession = undefined
    session = undefined
    if (trackId) selectedAudioIds.delete(trackId)
  }

  static async lyrics(trackId: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const catalog = await getSession()
    signal?.throwIfAborted()
    try {
      const shelf = await catalog.music.getLyrics(trackId)
      signal?.throwIfAborted()
      const text = shelf?.description.text?.trim()
      return text
        ? {
            text,
            source:
              shelf?.footer.text
                ?.trim()
                .replace(
                  /^(?:(?:fuente|source)\s*:\s*|(?:letra[s]? proporcionada[s]? por|lyrics provided by)\s+)/i,
                  '',
                ) || 'YouTube Music',
          }
        : null
    } catch (error) {
      signal?.throwIfAborted()
      // The SDK uses these errors for a missing lyrics tab or a provider message in that tab.
      if (
        error instanceof Error &&
        (error.message === 'Could not find target tab.' ||
          ('info' in error && error.info === trackId))
      )
        return null
      throw error
    }
  }

  static async albumMetadata(item: CatalogItem, signal?: AbortSignal) {
    signal?.throwIfAborted()
    // A menu closing must not cancel a shared browse needed by the album screen.
    const result = await queryClient.fetchQuery({
      queryKey: albumMetadataKey(item.id),
      staleTime: 5 * 60_000,
      retry: false,
      queryFn: ({ signal: shared }) =>
        measureCatalogPage('album_metadata', shared, async (link) => {
          const catalog = await getSession()
          link(catalog)
          shared.throwIfAborted()
          return readAlbumMetadata(catalog, item, shared)
        }),
    })
    signal?.throwIfAborted()
    return result
  }

  static async trackArtworkVariants(song: CatalogItem, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const catalog = await getSession()
    signal?.throwIfAborted()
    const info = await catalog.music.getInfo(song.id)
    signal?.throwIfAborted()
    const linked = linkedRecordingVariants(info, song.id).flatMap((variant) => {
      if (!variant?.video_id) return []
      const type = musicVideoType(variant.endpoint)
      if (variant.video_id !== song.id && !type) return []
      const album = albumFromTrackInfo(info, variant.video_id)
      const item = CatalogItemSchema.safeParse({
        ...song,
        id: variant.video_id,
        title: variant.title.toString() || song.title,
        artworkUri: bestArtwork(variant.thumbnail),
        durationMs: variant.duration?.seconds
          ? Math.round(variant.duration.seconds * 1000)
          : song.durationMs,
        musicVideoType: type ?? song.musicVideoType,
        album: album
          ? {
              id: album.id,
              title: album.title,
            }
          : variant.video_id === song.id
            ? song.album
            : undefined,
        equivalentSongIds:
          variant.video_id !== song.id
            ? [
                song.id,
              ]
            : song.equivalentSongIds,
      })
      return item.success
        ? [
            item.data,
          ]
        : []
    })
    // Some recordings have a normal playlist panel without an audio/video wrapper.
    const album = albumFromTrackInfo(info, song.id)
    if (album && !linked.some((variant) => variant.id === song.id))
      linked.push({
        ...song,
        album: {
          id: album.id,
          title: album.title,
        },
      })
    return linked
  }

  static async search(query: string, kind: CatalogKind, signal?: AbortSignal) {
    return (await CatalogService.searchPage(query, kind, undefined, signal)).items
  }

  static async searchPage(
    query: string,
    kind: CatalogSearchKind | 'video',
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<CatalogPage> {
    return measureCatalogPage(
      'search_page',
      signal,
      (linkSession) => CatalogService.loadSearchPage(query, kind, linkSession, cursor, signal),
      !!cursor,
    )
  }

  private static async loadSearchPage(
    query: string,
    kind: CatalogSearchKind | 'video',
    linkSession: (session: Innertube) => void,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<CatalogPage> {
    const term = query.trim()
    const videoSearch = kind === 'video'
    const expectedKind = videoSearch ? 'song' : kind === 'all' ? undefined : kind
    if (!term)
      return {
        items: [],
      }
    signal?.throwIfAborted()
    const catalog = await getSession()
    linkSession(catalog)
    signal?.throwIfAborted()
    if (cursor) {
      const response = await catalog.session.actions.execute('/search', {
        continuation: cursor,
        client: 'YTMUSIC',
      })
      signal?.throwIfAborted()
      if (!response.success) throw new Error('No se pudieron cargar más resultados')
      const page = Parser.parseResponse(response.data)
      const contents = page.continuation_contents
      const shelf = contents instanceof MusicShelfContinuation ? contents : undefined
      const nodes =
        shelf?.contents ??
        page.on_response_received_actions
          ?.filterType(YTNodes.AppendContinuationItemsAction)
          .flatMap((action) => action.contents ?? []) ??
        []
      return CatalogPageSchema.parse({
        items: normalizeItems(nodes, expectedKind, undefined, videoSearch).filter(
          (item) => !videoSearch || isMusicVideo(item),
        ),
        cursor: continuationToken(nodes, shelf?.continuation),
      })
    }
    const response = await catalog.music.search(term, {
      type: kind,
    })
    signal?.throwIfAborted()
    const items =
      response.contents?.flatMap((section) => {
        if (section instanceof YTNodes.MusicCardShelf) {
          const card = cardItem(section, videoSearch)
          const children = normalizeItems(
            section.contents ?? [],
            undefined,
            undefined,
            videoSearch,
          ).map((item) => {
            if (card?.kind === 'artist' && (item.kind === 'song' || item.kind === 'album'))
              return artistMetadata(item, card)
            if (card?.kind === 'album' && item.kind === 'song')
              return {
                ...item,
                subtitle: item.subtitle || card.subtitle,
                artists: item.artists?.length ? item.artists : card.artists,
                album: item.album ?? {
                  id: card.id,
                  title: card.title,
                },
              }
            return item
          })
          return card
            ? [
                card,
                ...children,
              ]
            : children
        }
        if (section instanceof YTNodes.MusicShelf || section instanceof YTNodes.ItemSection)
          return normalizeItems(section.contents ?? [], undefined, undefined, videoSearch)
        return []
      }) ?? []
    const shelf = response.contents?.find(
      (section): section is YTNodes.MusicShelf => section instanceof YTNodes.MusicShelf,
    )
    return CatalogPageSchema.parse({
      items: items.filter(
        (item) =>
          (!expectedKind || item.kind === expectedKind) && (!videoSearch || isMusicVideo(item)),
      ),
      cursor:
        kind === 'all' ? undefined : continuationToken(shelf?.contents ?? [], shelf?.continuation),
    })
  }

  static verifyVideoOnly(video: CatalogItem, signal?: AbortSignal): Promise<CatalogItem | null> {
    return verify(signal, async () => {
      signal?.throwIfAborted()
      if (!isSearchVideoCandidate(video)) return null
      // Start with a targeted song search; it avoids retrieving player metadata
      // for the many videos whose audio edition is already in the catalogue.
      const songs = await CatalogService.search(videoSongQuery(video), 'song', signal)
      signal?.throwIfAborted()
      if (hasAudioVersion(video, songs)) return null
      const catalog = await getSession(true)
      signal?.throwIfAborted()
      const info = await catalog.music.getInfo(video.id)
      signal?.throwIfAborted()
      if ((info.basic_info.id && info.basic_info.id !== video.id) || !canStartSabr(info))
        return null
      const variants = linkedRecordingVariants(info, video.id)
      if (variants.some((variant) => musicVideoType(variant?.endpoint) === 'MUSIC_VIDEO_TYPE_ATV'))
        return null
      const current =
        variants.find((variant) => variant?.video_id === video.id) ??
        info.page[1]?.contents_memo
          ?.getType(YTNodes.PlaylistPanelVideo)
          .find((entry) => entry.video_id === video.id)
      const artists = current?.artists?.flatMap((artist) =>
        artist.channel_id && artist.name
          ? [
              {
                id: artist.channel_id,
                title: artist.name,
              },
            ]
          : [],
      )
      const linkedIds = linkedRecordingIds(info, video.id)
      const album = albumFromTrackInfo(info, video.id)
      const item = CatalogItemSchema.parse({
        ...video,
        title: info.basic_info.title ?? video.title,
        durationMs:
          info.basic_info.duration === undefined
            ? video.durationMs
            : Math.round(info.basic_info.duration * 1000),
        musicVideoType:
          musicVideoType(current?.endpoint) ??
          (info.current_video_endpoint?.payload.videoId === video.id
            ? musicVideoType(info.current_video_endpoint)
            : undefined) ??
          video.musicVideoType,
        artists: artists?.length ? artists : video.artists,
        subtitle:
          artists?.map((artist) => artist.title).join(', ') ||
          video.subtitle ||
          info.basic_info.author,
        equivalentSongIds: [
          ...new Set([
            ...(video.equivalentSongIds ?? []),
            ...linkedIds,
          ]),
        ],
        album: album
          ? {
              id: album.id,
              title: album.title,
            }
          : video.album,
      })
      const hasArtistChannel =
        current?.artists?.some(
          (artist) =>
            artist.endpoint?.payload?.browseEndpointContextSupportedConfigs
              ?.browseEndpointContextMusicConfig?.pageType === 'MUSIC_PAGE_TYPE_ARTIST',
        ) ?? false
      return hasVideoSongCredits(item, hasArtistChannel) && !hasAudioVersion(item, songs)
        ? item
        : null
    })
  }

  static async detail(item: CatalogItem, signal?: AbortSignal): Promise<CatalogDetail> {
    return measureCatalogPage(`detail_${item.kind}`, signal, (linkSession) =>
      CatalogService.loadDetail(item, linkSession, signal),
    )
  }

  private static async loadDetail(
    item: CatalogItem,
    linkSession: (session: Innertube) => void,
    signal?: AbortSignal,
  ): Promise<CatalogDetail> {
    signal?.throwIfAborted()
    const catalog = await getSession(item.kind === 'song')
    linkSession(catalog)
    signal?.throwIfAborted()
    let items: CatalogItem[] = []
    let providerStatus: string | undefined
    let providerReason: string | undefined
    let reportedAudioFormats: string[] | undefined
    let directAudioFormats: string[] | undefined
    let audioOnlyAvailability: string | undefined
    let detail = item
    let releaseSources: CatalogArtistReleaseSources | undefined

    switch (item.kind) {
      case 'song': {
        const track = await catalog.music.getInfo(item.id)
        if (__DEV__) {
          console.log(
            '[Catalog] Configuración de reproducción cargada:',
            Boolean(catalog.session.player?.signature_timestamp),
          )
        }
        const { basic_info: info } = track
        detail = {
          ...item,
          title: info.title ?? item.title,
          equivalentSongIds: [
            ...new Set([
              ...(item.equivalentSongIds ?? []),
              ...linkedRecordingIds(track, item.id),
            ]),
          ],
          durationMs:
            info.duration === undefined ? item.durationMs : Math.round(info.duration * 1000),
        }
        providerStatus = track.playability_status?.status
        providerReason = track.playability_status?.reason
        const audioFormats =
          track.streaming_data?.adaptive_formats.filter(
            (format) => format.has_audio && !format.has_video,
          ) ?? []
        reportedAudioFormats = [
          ...new Set(audioFormats.map((format) => format.mime_type)),
        ]
        directAudioFormats = [
          ...new Set(
            audioFormats
              .filter(
                (format) => format.url && !format.drm_families?.length && !format.fair_play_key_uri,
              )
              .map((format) => format.mime_type),
          ),
        ]
        audioOnlyAvailability =
          track.playability_status?.audio_only_playability?.audio_only_availability
        break
      }
      case 'album': {
        const album = await CatalogService.albumMetadata(item, signal)
        detail = album.item
        items = await measureCatalogPage('album_audio_variants', signal, (link) => {
          link(catalog)
          return preferAlbumAudio(album.items, detail, signal)
        }).catch((error: unknown) => {
          signal?.throwIfAborted()
          diagnosticFailure(
            'catalog',
            'album_detail_fallback',
            error,
            {
              catalogSessionId: catalogSessionIds.get(catalog),
              stage: 'audio_variants',
              itemCount: album.items.length,
            },
            'warn',
          )
          return album.items
        })
        break
      }
      case 'artist': {
        const artist = await catalog.music.getArtist(item.id)
        detail = {
          ...item,
          title: artist.header?.title?.toString() || item.title,
          artworkUri: headerArtwork(artist.header) ?? item.artworkUri,
        }
        releaseSources = {}
        const sources = releaseSources
        items = artist.sections
          .flatMap((section) => {
            if (
              section instanceof YTNodes.MusicShelf &&
              /top songs|canciones más escuchadas|canciones principales|canciones populares/i.test(
                section.title.toString(),
              )
            )
              return normalizeItems(section.contents, 'song')
            if (!(section instanceof YTNodes.MusicCarouselShelf)) return []
            const title = section.header?.title.toString().toLocaleLowerCase() ?? ''
            const group = /^(álbumes|albums)$/.test(title)
              ? 'albums'
              : /single|sencillo|\beps?\b/.test(title)
                ? 'singles'
                : undefined
            if (!group) return []
            const endpoint = section.header?.more_content?.endpoint?.payload
            const ref = CatalogBrowseReferenceSchema.safeParse({
              id: endpoint?.browseId,
              params: endpoint?.params,
            })
            if (ref.success) sources[group] = ref.data
            return normalizeItems(section.contents, 'album').map((release) => ({
              ...release,
              releaseType: release.releaseType ?? (group === 'singles' ? 'single' : 'album'),
            }))
          })
          .map((entry) => artistMetadata(entry, detail))
        break
      }
      case 'playlist': {
        const playlist = await catalog.music.getPlaylist(item.id)
        const title =
          playlist.header && 'title' in playlist.header
            ? playlist.header.title.toString()
            : undefined
        detail = {
          ...item,
          title: title || item.title,
          artworkUri: headerArtwork(playlist.header) ?? item.artworkUri,
        }
        items = normalizeItems(playlist.items ?? [], 'song')
        let page = playlist
        const seenPages = new Set([
          playlist.items
            .map((entry) =>
              entry instanceof YTNodes.ContinuationItem ? entry.endpoint.payload.token : entry.id,
            )
            .join(','),
        ])
        while (page.has_continuation) {
          signal?.throwIfAborted()
          page = await page.getContinuation()
          signal?.throwIfAborted()
          const nextItems = normalizeItems(page.items ?? [], 'song')
          const key = page.items
            .map((entry) =>
              entry instanceof YTNodes.ContinuationItem ? entry.endpoint.payload.token : entry.id,
            )
            .join(',')
          if (seenPages.has(key)) break
          seenPages.add(key)
          items.push(...nextItems)
        }
        break
      }
    }

    signal?.throwIfAborted()
    return CatalogDetailSchema.parse({
      item: detail,
      items,
      releaseSources,
      providerStatus,
      providerReason,
      reportedAudioFormats,
      directAudioFormats,
      audioOnlyAvailability,
    })
  }

  static async readPlaylistForImport(id: string, signal?: AbortSignal, t = translators.es) {
    return measureCatalogPage('playlist_import', signal, (linkSession) =>
      CatalogService.loadPlaylistForImport(id, linkSession, t, signal),
    )
  }

  private static async loadPlaylistForImport(
    id: string,
    linkSession: (session: Innertube) => void,
    t: Translator,
    signal?: AbortSignal,
  ) {
    const catalog = await getSession()
    linkSession(catalog)
    signal?.throwIfAborted()
    try {
      let page = await catalog.music.getPlaylist(id)
      const title = page.header && 'title' in page.header ? page.header.title.toString() : undefined
      const artworkUri = headerArtwork(page.header)
      const tracks: {
        title: string
        artist?: string
        durationMs?: number
        youtubeId?: string
        match?: CatalogItem
      }[] = []
      const seen = new Set<string>()
      for (;;) {
        signal?.throwIfAborted()
        for (const node of page.items) {
          if (!(node instanceof YTNodes.MusicResponsiveListItem)) continue
          const song = normalize(node)
          tracks.push({
            title: song?.title ?? node.title ?? node.name ?? t('Canción no disponible'),
            artist:
              song?.subtitle ??
              node.artists?.map((artist) => artist.name).join(', ') ??
              node.author?.name,
            durationMs:
              song?.durationMs ||
              (node.duration?.seconds ? Math.round(node.duration.seconds * 1000) : undefined),
            youtubeId: node.id,
            match: song?.kind === 'song' ? song : undefined,
          })
        }
        if (!page.has_continuation) break
        const token =
          continuationToken(page.items) ??
          (page.page.continuation_contents instanceof MusicPlaylistShelfContinuation
            ? page.page.continuation_contents.continuation
            : undefined) ??
          page.page.contents_memo?.getType(YTNodes.MusicPlaylistShelf)?.[0]?.continuation ??
          page.items
            .map((node) => (node instanceof YTNodes.MusicResponsiveListItem ? node.id : node.type))
            .join(',')
        if (seen.has(token)) throw new Error('No se pudo leer la playlist completa')
        seen.add(token)
        page = await page.getContinuation()
      }
      if (tracks.length)
        return {
          title: title || t('Playlist importada'),
          artworkUri,
          tracks,
        }
      diagnostic('catalog', 'operation_fallback', {
        catalogSessionId: catalogSessionIds.get(catalog),
        operation: 'playlist_import',
        fallback: 'youtube_playlist',
        reason: 'music_playlist_empty',
      })
    } catch (error) {
      signal?.throwIfAborted()
      diagnosticFailure(
        'catalog',
        'operation_fallback',
        error,
        {
          catalogSessionId: catalogSessionIds.get(catalog),
          operation: 'playlist_import',
          fallback: 'youtube_playlist',
        },
        'info',
      )
      // Standard YouTube playlists may not be available through the music client.
      if (__DEV__) console.log('[Import] Consultando playlist de YouTube')
    }
    let page = await catalog.getPlaylist(id.replace(/^VL/, ''))
    const title = page.info.title ?? t('Playlist importada')
    const artworkUri = bestArtwork(page.info.thumbnails)
    const tracks: {
      title: string
      artist?: string
      durationMs?: number
      youtubeId?: string
    }[] = []
    const seen = new Set<string>()
    for (;;) {
      signal?.throwIfAborted()
      for (const node of page.items) {
        if (node instanceof YTNodes.PlaylistVideo) {
          tracks.push({
            title: node.title.toString() || t('Canción no disponible'),
            artist: node.author.name,
            durationMs: node.duration?.seconds
              ? Math.round(node.duration.seconds * 1000)
              : undefined,
            youtubeId: node.id,
          })
        } else
          tracks.push({
            title: t('Canción no disponible'),
          })
      }
      if (!page.has_continuation) break
      const key = page.items
        .map((node) =>
          node instanceof YTNodes.PlaylistVideo ? (node.set_video_id ?? node.id) : node.type,
        )
        .join(',')
      if (seen.has(key)) throw new Error('No se pudo leer la playlist completa')
      seen.add(key)
      page = await page.getContinuation()
    }
    if (!tracks.length) throw new Error('La playlist no contiene canciones accesibles')
    return {
      title,
      artworkUri,
      tracks,
    }
  }

  static async artistSongsPage(
    item: CatalogItem,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<CatalogPage> {
    return measureCatalogPage(
      'artist_songs',
      signal,
      (linkSession) => CatalogService.loadArtistSongsPage(item, linkSession, cursor, signal),
      !!cursor,
    )
  }

  private static async loadArtistSongsPage(
    item: CatalogItem,
    linkSession: (session: Innertube) => void,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<CatalogPage> {
    signal?.throwIfAborted()
    const catalog = await getSession()
    linkSession(catalog)
    signal?.throwIfAborted()
    if (cursor) {
      const response = await catalog.session.actions.execute('/browse', {
        client: 'YTMUSIC',
        continuation: cursor,
      })
      signal?.throwIfAborted()
      if (!response.success) throw new Error('No se pudieron cargar más canciones')
      const page = browsePage(Parser.parseResponse(response.data), 'song')
      return CatalogPageSchema.parse({
        ...page,
        items: page.items.map((song) => artistMetadata(song, item)),
      })
    }
    const artist = await catalog.music.getArtist(item.id)
    signal?.throwIfAborted()
    const shelf = artist.sections.find(
      (section): section is YTNodes.MusicShelf =>
        section instanceof YTNodes.MusicShelf &&
        /top songs|canciones más escuchadas|canciones principales|canciones populares/i.test(
          section.title.toString(),
        ),
    )
    if (!shelf)
      return {
        items: [],
      }
    if (!shelf.endpoint)
      return {
        items: normalizeItems(shelf.contents, 'song').map((song) => artistMetadata(song, item)),
      }
    const response = await shelf.endpoint.call(catalog.session.actions, {
      client: 'YTMUSIC',
      parse: true,
    })
    signal?.throwIfAborted()
    const page = browsePage(response, 'song')
    return CatalogPageSchema.parse({
      ...page,
      items: page.items.map((song) => artistMetadata(song, item)),
    })
  }

  static async artistReleasePage(
    artist: CatalogItem,
    source: CatalogBrowseReference,
    group: 'albums' | 'singles',
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<CatalogPage> {
    return measureCatalogPage(
      'artist_releases',
      signal,
      (linkSession) =>
        CatalogService.loadArtistReleasePage(artist, source, group, linkSession, cursor, signal),
      !!cursor,
    )
  }

  private static async loadArtistReleasePage(
    artist: CatalogItem,
    source: CatalogBrowseReference,
    group: 'albums' | 'singles',
    linkSession: (session: Innertube) => void,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<CatalogPage> {
    signal?.throwIfAborted()
    const catalog = await getSession()
    linkSession(catalog)
    signal?.throwIfAborted()
    const response = await catalog.session.actions.execute(
      '/browse',
      cursor
        ? {
            client: 'YTMUSIC',
            continuation: cursor,
          }
        : {
            client: 'YTMUSIC',
            browseId: source.id,
            params: source.params,
          },
    )
    signal?.throwIfAborted()
    if (!response.success) throw new Error('No se pudieron cargar los lanzamientos')
    const page = browsePage(Parser.parseResponse(response.data), 'album')
    return CatalogPageSchema.parse({
      ...page,
      items: page.items.map((entry) =>
        artistMetadata(
          {
            ...entry,
            releaseType: entry.releaseType ?? (group === 'singles' ? 'single' : 'album'),
          },
          artist,
        ),
      ),
    })
  }

  static async newReleases(
    audience: MusicReleaseAudience,
    signal?: AbortSignal,
  ): Promise<CatalogItem[]> {
    return measureCatalogPage('new_releases', signal, (linkSession) =>
      CatalogService.loadNewReleases(audience, linkSession, signal),
    )
  }

  private static releaseDetail(kind: 'album' | 'artist', id: string) {
    const item: CatalogItem = {
      provider: 'youtube-music',
      kind,
      id,
      title: id,
    }
    const cached = queryClient.getQueryState<CatalogDetail>(catalogDetailKey(item))
    if (cached?.data && Date.now() - cached.dataUpdatedAt < RELEASE_CATALOG_STALE_TIME)
      return cached.data

    return queryClient.fetchQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'release-audience-detail',
        kind,
        id,
      ],
      queryFn: ({ signal }) => CatalogService.detail(item, signal),
      staleTime: RELEASE_CATALOG_STALE_TIME,
      retry: false,
    })
  }

  private static exploreReleases(catalog: Innertube) {
    return queryClient.fetchQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'explore-releases',
      ],
      staleTime: RELEASE_CATALOG_STALE_TIME,
      retry: false,
      queryFn: async ({ signal }) => {
        const explore = await catalog.music.getExplore()
        signal.throwIfAborted()
        const shelf = explore.sections.find((section) =>
          /álbumes y singles nuevos|new albums and singles|nuevos álbumes|novedades/i.test(
            section.header?.title.toString() ?? '',
          ),
        )
        const releases = normalizeItems(shelf?.contents ?? [], 'album')
        const more =
          shelf instanceof YTNodes.MusicCarouselShelf
            ? shelf.header?.more_content?.endpoint?.payload
            : undefined
        const moreRef = CatalogBrowseReferenceSchema.safeParse({
          id: more?.browseId,
          params: more?.params,
        })
        if (moreRef.success) {
          try {
            const response = await catalog.session.actions.execute('/browse', {
              client: 'YTMUSIC',
              browseId: moreRef.data.id,
              params: moreRef.data.params,
            })
            signal.throwIfAborted()
            if (response.success)
              releases.push(...browsePage(Parser.parseResponse(response.data), 'album').items)
          } catch (error) {
            signal.throwIfAborted()
            if (!releases.length) throw error
            diagnosticFailure('catalog', 'explore_releases_continuation_failed', error, {}, 'warn')
          }
        }
        return releases
      },
    })
  }

  private static async loadNewReleases(
    audience: MusicReleaseAudience,
    linkSession: (session: Innertube) => void,
    signal?: AbortSignal,
  ): Promise<CatalogItem[]> {
    const artistIds = new Set(audience.artistIds)
    const artistNames = new Set(audience.artistNames)
    const unresolvedNames = new Set(audience.unresolvedArtistNames)
    if (!artistIds.size && !artistNames.size && !audience.albumIds.length) return []
    signal?.throwIfAborted()
    const catalog = await getSession()
    linkSession(catalog)
    signal?.throwIfAborted()
    let releases: CatalogItem[] = []
    let exploreError: unknown
    try {
      releases = await CatalogService.exploreReleases(catalog)
    } catch (error) {
      signal?.throwIfAborted()
      exploreError = error
    }
    signal?.throwIfAborted()
    const candidates = [
      ...new Map(
        releases.map((item) => [
          item.id,
          item,
        ]),
      ).values(),
    ]

    // Saved remote albums currently persist IDs. Resolve their credits when needed
    // so they qualify even after the search cache has expired.
    for (let i = 0; i < audience.albumIds.length; i += 4) {
      signal?.throwIfAborted()
      const details = await Promise.allSettled(
        audience.albumIds.slice(i, i + 4).map((id) => CatalogService.releaseDetail('album', id)),
      )
      signal?.throwIfAborted()
      for (const result of details) {
        if (result.status !== 'fulfilled') continue
        for (const artist of result.value.item.artists ?? []) {
          artistIds.add(artist.id)
          artistNames.add(artistNameKey(artist.title))
          unresolvedNames.delete(artistNameKey(artist.title))
        }
        for (const name of artistCreditNames(result.value.item.subtitle)) artistNames.add(name)
      }
    }

    // Some release cards provide the artist name without an artist identifier.
    const unresolvedArtists = audience.unresolvedArtistIds.filter(
      (id) => !candidates.some((item) => item.artists?.some((artist) => artist.id === id)),
    )
    const priorityArtistIds = new Set(audience.priorityArtists.map((artist) => artist.id))
    const artistDetailIds = [
      ...new Set([
        ...priorityArtistIds,
        ...unresolvedArtists,
      ]),
    ]
    const artistDetails = new Map<string, CatalogDetail>()
    // Explicitly saved artists have their own release candidates even when
    // Explore already supplied enough releases from other artists.
    for (let i = 0; i < artistDetailIds.length; i += 4) {
      signal?.throwIfAborted()
      const details = await Promise.allSettled(
        artistDetailIds.slice(i, i + 4).map((id) => CatalogService.releaseDetail('artist', id)),
      )
      signal?.throwIfAborted()
      for (const result of details) {
        if (result.status !== 'fulfilled') continue
        const artist = result.value.item
        artistDetails.set(artist.id, result.value)
        artistNames.add(artistNameKey(artist.title))
        unresolvedNames.delete(artistNameKey(artist.title))
      }
    }

    const priorityArtists = audience.priorityArtists.map((artist) => ({
      ...artist,
      title: artistDetails.get(artist.id)?.item.title ?? artist.title,
    }))
    const matches = new Map(
      candidates
        .filter((item) => releaseMatchesAudience(item, artistIds, artistNames))
        .map((item) => [
          item.id,
          item,
        ]),
    )
    function appendReleases(releases: CatalogItem[]) {
      for (const release of releases.sort((a, b) => (b.year ?? 0) - (a.year ?? 0))) {
        const existing = matches.get(release.id)
        if (!existing) {
          matches.set(release.id, release)
          continue
        }
        const artists = new Map(
          [
            ...(existing.artists ?? []),
            ...(release.artists ?? []),
          ].map((credit) => [
            credit.id,
            credit,
          ]),
        )
        matches.set(release.id, {
          ...existing,
          year: existing.year ?? release.year,
          releaseType: existing.releaseType ?? release.releaseType,
          artists: [
            ...artists.values(),
          ],
        })
      }
    }
    appendReleases(
      [
        ...artistDetails.values(),
      ]
        .filter((detail) => priorityArtistIds.has(detail.item.id))
        .flatMap(recentArtistReleases),
    )

    function rankedReleases() {
      return prioritizeReleases(
        [
          ...matches.values(),
        ],
        priorityArtists,
        artistIds,
        artistNames,
      )
    }

    if (rankedReleases().length < NEW_RELEASE_LIMIT) {
      const names = [
        ...unresolvedNames,
      ]
      for (let i = 0; i < names.length; i += 4) {
        signal?.throwIfAborted()
        const results = await Promise.allSettled(
          names.slice(i, i + 4).map((name) =>
            queryClient.fetchQuery({
              queryKey: [
                'catalog',
                'youtube-music',
                'release-artist-by-name',
                name,
              ],
              staleTime: RELEASE_CATALOG_STALE_TIME,
              retry: false,
              queryFn: async ({ signal }) => {
                const artists = await CatalogService.search(name, 'artist', signal)
                return artists.find((artist) => artistNameKey(artist.title) === name) ?? null
              },
            }),
          ),
        )
        signal?.throwIfAborted()
        for (const result of results) {
          if (result.status === 'fulfilled' && result.value) artistIds.add(result.value.id)
        }
      }
      const ids = [
        ...artistIds,
      ]
      const fallback: CatalogItem[] = []
      for (let i = 0; i < ids.length; i += 4) {
        signal?.throwIfAborted()
        const details = await Promise.allSettled(
          ids
            .slice(i, i + 4)
            .map((id) => artistDetails.get(id) ?? CatalogService.releaseDetail('artist', id)),
        )
        signal?.throwIfAborted()
        for (const result of details) {
          if (result.status !== 'fulfilled') continue
          const { item: artist } = result.value
          artistNames.add(artistNameKey(artist.title))
          fallback.push(...recentArtistReleases(result.value))
        }
      }
      appendReleases(fallback)
    }

    if (!matches.size && exploreError) throw exploreError
    return CatalogPageSchema.parse({
      items: rankedReleases().slice(0, NEW_RELEASE_LIMIT),
    }).items
  }

  /** Resolve each playback request afresh. Temporary URLs stay outside the catalogue cache. */
  static async resolveAudio(trackId: string, signal?: AbortSignal): Promise<CatalogAudioSource> {
    signal?.throwIfAborted()
    const catalog = await getSession(true)
    signal?.throwIfAborted()
    const track = await catalog.music.getInfo(trackId)
    signal?.throwIfAborted()
    if (track.playability_status?.status !== 'OK') {
      throw new Error(
        track.playability_status?.reason || 'La canción no está disponible para reproducir',
      )
    }
    if (
      track.playability_status.audio_only_playability?.audio_only_availability !==
      'FEATURE_AVAILABILITY_ALLOWED'
    ) {
      throw new Error(
        'El proveedor no indica disponibilidad de reproducción de audio independiente',
      )
    }

    // AAC/MP4 works with the native audio engines on both supported platforms.
    const formats = (track.streaming_data?.adaptive_formats ?? [])
      .filter(
        (format) =>
          format.has_audio &&
          !format.has_video &&
          format.mime_type.startsWith('audio/mp4') &&
          !format.drm_families?.length &&
          !format.fair_play_key_uri &&
          !format.drm_track_type &&
          !format.is_type_otf &&
          (format.url || format.signature_cipher || format.cipher),
      )
      .sort((first, second) => second.bitrate - first.bitrate)
    const format = formats[0]
    if (!format || !catalog.session.player)
      throw new Error('No hay un formato de audio nativo compatible')

    const uri = await format.decipher(catalog.session.player)
    signal?.throwIfAborted()
    const url = new URL(uri)
    url.searchParams.set('cpn', track.cpn)
    const cipher = format.signature_cipher ?? format.cipher
    const signatureParam = cipher && (new URLSearchParams(cipher).get('sp') || 'signature')
    if (signatureParam && !url.searchParams.get(signatureParam)) {
      throw new Error('No se pudo resolver la firma del audio')
    }
    if (url.searchParams.get('n')?.startsWith('enhanced_except_')) {
      throw new Error('El intérprete no pudo resolver el parámetro de reproducción')
    }
    const expires = url.searchParams.get('expire')
    const expiresAt =
      expires && Number.isFinite(Number(expires)) ? Number(expires) * 1000 : undefined
    if (expiresAt !== undefined && expiresAt <= Date.now())
      throw new Error('El enlace de audio ha caducado')
    const source = CatalogAudioSourceSchema.parse({
      provider: 'youtube-music',
      trackId,
      uri: url.toString(),
      mimeType: format.mime_type,
      headers: Constants.STREAM_HEADERS,
      expiresAt,
    })
    if (__DEV__) {
      console.log(
        `[Catalog] URL de audio resuelta · formato ${format.itag} · firma=${Boolean(signatureParam)} · comprobando acceso`,
      )
      console.log(
        `[Catalog] Transporte · cliente=${url.searchParams.get('c')} · PO Token=${url.searchParams.has('pot')} · SABR=${Boolean(track.streaming_data?.server_abr_streaming_url)}`,
      )
      console.log(`[Catalog] URL de audio: ${source.uri}`)
    }
    await verifyAudioAccess(source.uri, signal)
    return source
  }

  /** Resolve and accredit a short-lived audio source. No credential is persisted. */
  static async resolveSabrDescriptor(
    trackId: string,
    signal: AbortSignal,
    onResult: (line: string) => void,
    mintPoToken?: SabrMint,
    metadata?: CatalogItem,
  ) {
    signal.throwIfAborted()
    const resolutionStarted = Date.now()
    const catalog = await getSession(true)
    const sessionReady = Date.now()
    signal.throwIfAborted()
    let selected = metadata
      ? await preferredSabrTrack(catalog, trackId, metadata, signal)
      : {
          id: trackId,
          info: await catalog.music.getInfo(trackId),
        }
    signal.throwIfAborted()
    const pinned = metadata && selectedAudioIds.get(trackId)
    if (pinned && pinned !== selected.id) {
      selected = {
        id: pinned,
        info: await catalog.music.getInfo(pinned),
      }
    }
    const variantReady = Date.now()
    const { id: providerId, info: track } = selected
    const recentAlbum =
      albumFromSong(metadata) ??
      albumFromTrackInfo(track, providerId) ??
      selectedAudioAlbums.get(trackId)
    signal.throwIfAborted()
    if (track.playability_status?.status !== 'OK') {
      throw new Error(track.playability_status?.reason || 'La canción no está disponible')
    }
    if (
      track.playability_status.audio_only_playability?.audio_only_availability !==
      'FEATURE_AVAILABILITY_ALLOWED'
    ) {
      throw new Error('El proveedor no indica disponibilidad de audio independiente')
    }

    const streamingUrl = track.streaming_data?.server_abr_streaming_url
    const ustreamer =
      track.player_config?.media_common_config.media_ustreamer_request_config
        ?.video_playback_ustreamer_config
    onResult(`YouTube Music · SABR=${Boolean(streamingUrl)} · configuración=${Boolean(ustreamer)}`)
    if (!streamingUrl || !ustreamer || !catalog.session.player) {
      throw new Error('La respuesta musical no incluye toda la configuración SABR')
    }
    const formats = sabrAudioFormats(track)
    if (!formats.length) throw new Error('No hay audio AAC/MP4 disponible para SABR')
    if (metadata) selectedAudioIds.set(trackId, providerId)
    if (providerId !== trackId) onResult('YouTube Music · variante de audio seleccionada')

    const { buildSabrFormat, chooseFormat, buildAudioCapability } = await import(
      'googlevideo/utils'
    )
    const selectedFormat = chooseFormat(formats.map(buildSabrFormat), undefined, {
      isAudio: true,
      container: 'mp4',
      preferredAudioCodec: 'aac',
    })
    if (!selectedFormat) throw new Error('No se pudo seleccionar el formato SABR')
    const uri = CatalogMediaUriSchema.parse(await catalog.session.player.decipher(streamingUrl))
    const accreditationStarted = Date.now()
    const mintedToken = await mintPoToken?.(providerId, signal).catch((error: unknown) => {
      diagnostic('catalog', 'accreditation_finished', {
        providerId,
        outcome: signal.aborted ? 'cancelled' : 'failed',
        elapsedMs: Date.now() - accreditationStarted,
      })
      throw error
    })
    const accreditedAt = Date.now()
    const poToken = mintedToken
      ? btoa(String.fromCharCode(...mintedToken))
      : catalog.session.po_token
    signal.throwIfAborted()
    const client = Constants.CLIENTS.YTMUSIC
    const capability = buildAudioCapability(selectedFormat)
    const descriptor = {
      providerId,
      url: uri,
      ustreamerConfig: ustreamer,
      poToken,
      clientName: Number(Constants.CLIENT_NAME_IDS.WEB_REMIX),
      clientVersion: client.VERSION,
      format: {
        itag: selectedFormat.itag,
        lastModified: String(selectedFormat.lastModified),
        xtags: selectedFormat.xtags,
        mimeType: selectedFormat.mimeType ?? 'audio/mp4',
        durationMs: selectedFormat.approxDurationMs,
        targetDurationSec: selectedFormat.targetDurationSec ?? 5,
        bitrate: selectedFormat.bitrate ?? 0,
        audioTrackId: selectedFormat.audioTrackId,
        isDrc: selectedFormat.isDrc ?? false,
        isVb: selectedFormat.isVb,
        audioCodec: capability?.audioCodec,
        spatialCapabilityBitmask: capability?.spatialCapabilityBitmask,
        numChannels: capability?.numChannels,
      },
    }
    const expiry = Number(new URL(uri).searchParams.get('expire'))
    return {
      descriptor,
      timing: {
        sessionMs: sessionReady - resolutionStarted,
        variantMs: variantReady - sessionReady,
        formatMs: accreditationStarted - variantReady,
        catalogAndDecipherMs: accreditationStarted - sessionReady,
        accreditationMs: accreditedAt - accreditationStarted,
        resolutionMs: accreditedAt - resolutionStarted,
      },
      urlExpiresAt: expiry > 0 ? expiry * 1000 : undefined,
      attestationExpiresAt: attestationExpiresAt(mintedToken),
      selectedFormat,
      recentAlbum,
      equivalentSongIds: confirmedAudioIds.get(trackId),
    }
  }

  /** Shared short-lived work for playback, reservation and downloads. */
  static resolvePreparedSabrDescriptor(
    trackId: string,
    signal: AbortSignal,
    purpose: SourcePurpose,
    mintPoToken: SabrMint,
    metadata?: CatalogItem,
    onResult: (line: string) => void = () => undefined,
  ) {
    const generation = sourceContextGeneration()
    const key = `${generation}:${metadata ? 'catalog' : 'exact'}:${trackId}`
    return preparedSabr.get(
      key,
      signal,
      async (workSignal) => {
        const value = await CatalogService.resolveSabrDescriptor(
          trackId,
          workSignal,
          onResult,
          mintPoToken,
          metadata,
        )
        workSignal.throwIfAborted()
        const expiresAt =
          generation === sourceContextGeneration()
            ? Math.min(
                value.urlExpiresAt ? value.urlExpiresAt - 30_000 : 0,
                value.attestationExpiresAt ?? 0,
                Date.now() + 120_000,
              )
            : 0
        diagnostic('catalog', 'descriptor_prepared', {
          providerId: value.descriptor.providerId,
          purpose,
          generation,
          ...value.timing,
          urlValidityMs: value.urlExpiresAt ? value.urlExpiresAt - Date.now() : undefined,
          attestationValidityMs: value.attestationExpiresAt
            ? value.attestationExpiresAt - Date.now()
            : undefined,
          reuseValidityMs: Math.max(0, expiresAt - Date.now()),
        })
        return {
          value,
          expiresAt,
        }
      },
      (pending) =>
        diagnostic('catalog', 'descriptor_reused', {
          trackId,
          purpose,
          generation,
          pending,
        }),
      purpose,
    )
  }

  /** Reference audio-only SABR transport (googlevideo). */
  static async openSabrAudio(
    trackId: string,
    signal: AbortSignal,
    onResult: (line: string) => void,
    paced = false,
    mintPoToken?: SabrMint,
    startTimeMs = 0,
    metadata?: CatalogItem,
  ) {
    const resolution = await CatalogService.resolveSabrDescriptor(
      trackId,
      signal,
      onResult,
      mintPoToken,
      metadata,
    )
    return CatalogService.openResolvedSabrAudio(resolution, signal, onResult, paced, startTimeMs)
  }

  static async openResolvedSabrAudio(
    resolution: Awaited<ReturnType<typeof CatalogService.resolveSabrDescriptor>>,
    signal: AbortSignal,
    onResult: (line: string) => void,
    paced = false,
    startTimeMs = 0,
  ) {
    signal.throwIfAborted()
    const { SabrStream } = await import('googlevideo/sabr-stream')
    const { EnabledTrackTypes } = await import('googlevideo/utils')
    const { descriptor, selectedFormat, recentAlbum, equivalentSongIds } = resolution
    const { providerId, url, ustreamerConfig, poToken, clientName, clientVersion } = descriptor
    let previousResponse: string | undefined
    const diagnosticStreamId = `sabr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    let nextRequestId = 0
    const stream = new SabrStream({
      videoId: providerId,
      serverAbrStreamingUrl: url,
      videoPlaybackUstreamerConfig: ustreamerConfig,
      clientInfo: {
        clientName,
        clientVersion,
      },
      formats: [
        selectedFormat,
      ],
      poToken,
      audioHighWaterMark: paced ? 262144 : undefined,
      fetchFunction: async (input, init) => {
        signal.throwIfAborted()
        const requestUri = input instanceof Request ? input.url : String(input)
        CatalogMediaUriSchema.parse(requestUri)
        const requestId = ++nextRequestId
        const started = Date.now()
        diagnostic('sabr', 'http_request', {
          providerId,
          diagnosticStreamId,
          requestId,
          startTimeMs,
          paced,
        })
        let response: Response
        try {
          response = await fetch(input, init)
        } catch (error) {
          if (!signal.aborted)
            diagnosticFailure('sabr', 'http_error', error, {
              providerId,
              diagnosticStreamId,
              requestId,
              elapsedMs: Date.now() - started,
            })
          throw error
        }
        diagnostic(
          'sabr',
          'http_response',
          {
            providerId,
            diagnosticStreamId,
            requestId,
            status: response.status,
            elapsedMs: Date.now() - started,
            contentLength: Number(response.headers.get('content-length') ?? 0),
          },
          response.ok ? 'info' : 'warn',
        )
        signal.throwIfAborted()
        const line = `SABR HTTP ${response.status} · ${response.headers.get('content-type') ?? 'Sin MIME'}`
        if (line !== previousResponse) {
          onResult(line)
          previousResponse = line
        }
        return response
      },
    })
    let protectionStatus: number | undefined
    stream.on('streamProtectionStatusUpdate', ({ status }) => {
      if (status !== protectionStatus) {
        protectionStatus = status
        diagnostic(
          'sabr',
          'protection_status',
          {
            providerId,
            diagnosticStreamId,
            status,
          },
          status === 3 ? 'error' : 'info',
        )
        onResult(`Protección de streaming · estado ${status}`)
      }
      if (status === 3) void stream.abort().catch(() => undefined)
    })
    stream.on('error', (error) => {
      if (!signal.aborted)
        diagnosticFailure('sabr', 'stream_error', error, {
          providerId,
          diagnosticStreamId,
        })
    })
    stream.on('finish', () =>
      diagnostic('sabr', 'stream_finished', {
        providerId,
        diagnosticStreamId,
      }),
    )
    const { audioStream, selectedFormats } = stream.start({
      enabledTrackTypes: EnabledTrackTypes.AUDIO_ONLY,
      audioFormat: selectedFormat,
      isPostLiveDvr: false,
      startTimeMs: Math.min(
        startTimeMs,
        Math.max(0, (selectedFormat.approxDurationMs || Infinity) - 20),
      ),
      maxRetries: 0,
      stallDetectionMs: paced ? 30000 : 15000,
    })
    return {
      stream,
      audioStream,
      format: selectedFormats.audioFormat,
      providerId,
      recentAlbum,
      equivalentSongIds,
      diagnosticStreamId,
    }
  }
}
