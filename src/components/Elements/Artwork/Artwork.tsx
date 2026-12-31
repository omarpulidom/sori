import { Image as ExpoImage, type ImageProps } from 'expo-image'
import {
  type ComponentProps,
  memo,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  Image,
  type ImageSourcePropType,
  type ImageURISource,
  StyleSheet,
  View,
} from 'react-native'

import {
  cacheArtwork,
  discardArtwork,
  getCachedArtwork,
  isRemoteArtwork,
  requestArtwork,
  subscribeCachedArtwork,
} from '@/lib/artworkCache'
import { diagnostic } from '@/lib/diagnostics'
import type { PlayerTrack } from '@/lib/musicData'
import { useSongArtworkUri } from '@/store/songArtwork'
import { findDownload, useTrackDownloads } from '@/store/trackDownloads'

export function useTrackArtwork(track?: PlayerTrack): ImageSourcePropType {
  const downloaded = useTrackDownloads(
    (state) => !!track && !!findDownload(state.readyRecords, track.id, track.catalogItem),
  )
  const override = useSongArtworkUri(track)
  const artwork = track?.artwork ?? require('../../../assets/images/vinyl-record.png')
  const uri =
    downloaded && !override && typeof artwork !== 'number' && !Array.isArray(artwork)
      ? (artwork as ImageURISource).uri
      : undefined
  const remote = isRemoteArtwork(uri) ? uri : undefined
  const subscribe = useCallback(
    (listener: () => void) => (remote ? subscribeCachedArtwork(remote, listener) : () => {}),
    [
      remote,
    ],
  )
  const getSnapshot = useCallback(
    () => (remote ? getCachedArtwork(remote) : undefined),
    [
      remote,
    ],
  )
  const cached = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  if (override)
    return {
      uri: override,
    }
  if (!remote) return artwork
  return cached
    ? {
        uri: cached,
      }
    : require('../../../assets/images/vinyl-record.png')
}

const pendingPrefetches = new Map<string, Promise<boolean>>()

export function preloadArtwork(source: ImageSourcePropType) {
  return typeof source === 'number' ? preloadArtworkSource(source) : Promise.resolve(false)
}

export function preloadArtworkSource(source: ImageSourcePropType) {
  const uri =
    typeof source === 'number'
      ? Image.resolveAssetSource(source)?.uri
      : Array.isArray(source)
        ? (source as ImageURISource[])[0]?.uri
        : (source as ImageURISource).uri
  if (!uri) return Promise.resolve(false)
  if (isRemoteArtwork(uri)) return cacheArtwork(uri).then(Boolean)
  const pending = pendingPrefetches.get(uri)
  if (pending) return pending
  const request = ExpoImage.prefetch(uri, 'memory')
    .catch(() => false)
    .finally(() => pendingPrefetches.delete(uri))
  pendingPrefetches.set(uri, request)
  return request
}

function nativeSource(source: ImageSourcePropType): ImageProps['source'] {
  if (typeof source === 'number') return source
  return Array.isArray(source)
    ? [
        ...(source as readonly ImageURISource[]),
      ]
    : (source as ImageURISource)
}

function useArtworkSource(source: ImageSourcePropType) {
  const uri =
    typeof source === 'number' || Array.isArray(source) ? undefined : (source as ImageURISource).uri
  const remote = isRemoteArtwork(uri) ? uri : undefined
  const [result, setResult] = useState<{
    remote: string
    local?: string
    artworkAttemptId?: number
  }>()
  const [missing, setMissing] = useState<string>()
  const cached = remote ? getCachedArtwork(remote) : undefined
  const current = result?.remote === remote ? result : undefined
  const needsRequest = !!remote && !cached && !current
  useEffect(() => {
    if (!remote || !needsRequest) return
    setMissing(undefined)
    let mounted = true
    const { artworkAttemptId, result } = requestArtwork(remote)
    void result.then((local) => {
      if (mounted)
        setResult({
          remote,
          local,
          artworkAttemptId,
        })
    })
    return () => {
      mounted = false
    }
  }, [
    remote,
    needsRequest,
  ])

  if (!remote)
    return {
      display: nativeSource(source),
    }
  const local = cached ?? current?.local
  if (local)
    return {
      display: {
        uri: local,
      },
      onError: () => {
        diagnostic('artwork', 'display_fallback', {
          artworkAttemptId: current?.artworkAttemptId,
          trigger: 'local_decode_failed',
        })
        discardArtwork(remote, local)
        setResult({
          remote,
          artworkAttemptId: current?.artworkAttemptId,
        })
      },
    }
  return {
    display:
      missing === remote
        ? require('../../../assets/images/vinyl-record.png')
        : current
          ? nativeSource(source)
          : undefined,
    onLoad: current
      ? () =>
          diagnostic('artwork', 'display_fallback_finished', {
            artworkAttemptId: current.artworkAttemptId,
            outcome: 'image_loaded',
          })
      : undefined,
    onError:
      current && missing !== remote
        ? () => {
            setMissing(remote)
            diagnostic(
              'artwork',
              'display_fallback_finished',
              {
                artworkAttemptId: current.artworkAttemptId,
                outcome: 'image_missing',
              },
              'warn',
            )
          }
        : undefined,
  }
}

type ArtworkProps = {
  source: ImageSourcePropType
  size?: number
  className?: string
  style?: ComponentProps<typeof View>['style']
  ref?: ComponentProps<typeof View>['ref']
  resizeMode?: 'cover' | 'contain' | 'stretch'
  blurRadius?: number
  transition?: ImageProps['transition']
  onLoad?: ImageProps['onLoad']
}

export const Artwork = memo(function Artwork({
  source,
  size,
  className,
  style,
  ref,
  resizeMode = 'cover',
  blurRadius,
  transition = 0,
  onLoad,
}: ArtworkProps) {
  const { display, onError, onLoad: onFallbackLoad } = useArtworkSource(source)
  return (
    <View
      ref={ref}
      collapsable={false}
      className={className}
      style={[
        style,
        styles.clip,
      ]}
    >
      <ExpoImage
        source={display}
        placeholder={
          typeof source === 'number'
            ? undefined
            : require('../../../assets/images/vinyl-record.png')
        }
        placeholderContentFit='cover'
        recyclingKey={
          transition
            ? undefined
            : typeof source === 'number'
              ? String(source)
              : JSON.stringify(source)
        }
        contentFit={resizeMode === 'stretch' ? 'fill' : resizeMode}
        blurRadius={blurRadius}
        cachePolicy='memory'
        onError={onError}
        allowDownscaling
        enforceEarlyResizing={size !== undefined}
        transition={transition}
        style={StyleSheet.absoluteFill}
        onLoad={
          onFallbackLoad
            ? (event) => {
                onFallbackLoad()
                onLoad?.(event)
              }
            : onLoad
        }
      />
    </View>
  )
})

// Cover Focus uses the same square and corner radius in the player and song detail.
export function focusedCoverSize(width: number, availableHeight: number) {
  return Math.max(0, Math.floor(Math.min(availableHeight, width - 32, 390)))
}

export function FocusedCover({ source, size }: { source: ImageSourcePropType; size: number }) {
  return (
    <Artwork
      source={source}
      size={size}
      style={{
        width: size,
        height: size,
        borderRadius: 10,
      }}
    />
  )
}

export const ArtworkBackdrop = memo(function ArtworkBackdrop({
  source,
  blurRadius = 100,
  transition,
}: {
  source: ImageSourcePropType
  blurRadius?: number
  transition?: ImageProps['transition']
}) {
  return (
    <View pointerEvents='none' style={StyleSheet.absoluteFill}>
      <Artwork
        source={source}
        blurRadius={blurRadius}
        transition={transition}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.backdropTint} />
    </View>
  )
})

const styles = StyleSheet.create({
  clip: {
    overflow: 'hidden',
  },
  backdropTint: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(15, 22, 32, 0.46)',
  },
})
