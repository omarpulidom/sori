import { router, useFocusEffect } from 'expo-router'
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
} from 'react'
import { type ImageSourcePropType, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  type Collection,
  useCollectionArtwork,
} from '@/components/Elements/CollectionTransition/CollectionTransition'
import {
  DOCK_BOTTOM,
  DOCK_GAP,
  PLAYER_HEIGHT,
  TAB_HEIGHT,
  useTabDock,
} from '@/components/Elements/TabDock/DockContext'
import {
  type HomeAlbum,
  hasRequestedHomeArtwork,
  initialHomeAlbum,
  preloadHomeArtwork,
} from '@/lib/homeAlbumArtwork'
import { type Rect, rankVisibleAlbums } from '@/lib/homeAlbumVisibility'

type Rail = 'vinyls' | 'recent' | 'releases'
type Measurable = Pick<ComponentRef<typeof View>, 'measureInWindow'>
type AlbumTarget = HomeAlbum & {
  rail: Rail
  view: Measurable
}

function measure(view: Measurable) {
  return new Promise<Rect | undefined>((resolve) =>
    view.measureInWindow((x, y, width, height) =>
      resolve(
        width > 0 && height > 0
          ? {
              x,
              y,
              width,
              height,
            }
          : undefined,
      ),
    ),
  )
}

const HomeAlbumPreloadContext = createContext<{
  refresh: () => void
  registerRail: (rail: Rail, view: Measurable | null) => void
  registerArtwork: (rail: Rail, album: HomeAlbum, view: Measurable | null) => void
} | null>(null)

export function HomeAlbumPreload({ children }: { children: ReactNode }) {
  const viewport = useRef<ComponentRef<typeof View>>(null)
  const rails = useRef(new Map<Rail, Measurable>())
  const targets = useRef(new Map<string, AlbumTarget>())
  const ranked = useRef<HomeAlbum[]>([])
  const focused = useRef(false)
  const firstFocus = useRef(true)
  const prefetchedId = useRef<string>(undefined)
  const revision = useRef(0)
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const artworkIdle = useRef<number>(undefined)
  const awaitingArtwork = useRef(false)
  const { height } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const { progress: dockProgress } = useTabDock()

  const queueArtwork = useCallback(function queueNextArtwork() {
    if (!focused.current || artworkIdle.current !== undefined || awaitingArtwork.current) return
    if (!ranked.current.some((album) => !hasRequestedHomeArtwork(album.id))) return

    artworkIdle.current = requestIdleCallback(() => {
      artworkIdle.current = undefined
      if (!focused.current) return
      const next = ranked.current.find((album) => !hasRequestedHomeArtwork(album.id))
      if (!next) return

      awaitingArtwork.current = true
      void preloadHomeArtwork(next).finally(() => {
        awaitingArtwork.current = false
        queueNextArtwork()
      })
    })
  }, [])

  const prefetchDetail = useCallback((album: HomeAlbum) => {
    const { id, catalogParam, collectionView } = album
    if (prefetchedId.current === id) return
    prefetchedId.current = id
    router.prefetch({
      pathname: '/collection',
      params: {
        kind: 'album',
        id,
        catalogItem: catalogParam,
        view: collectionView,
      },
    })
  }, [])

  const clearQueue = useCallback(() => {
    ++revision.current
    ranked.current = []
    clearTimeout(refreshTimer.current)
    if (artworkIdle.current !== undefined) {
      cancelIdleCallback(artworkIdle.current)
      artworkIdle.current = undefined
    }
  }, [])

  const snapshot = useCallback(
    async (version: number) => {
      if (!viewport.current) return
      const railFrames = new Map(
        [
          ...rails.current,
        ].map(([rail, view]) => [
          rail,
          measure(view),
        ]),
      )
      const [visibleViewport, albums] = await Promise.all([
        measure(viewport.current),
        Promise.all(
          [
            ...targets.current.values(),
          ].map(async ({ id, artwork, catalogParam, rail, view }) => {
            const [frame, railFrame] = await Promise.all([
              measure(view),
              railFrames.get(rail),
            ])
            return frame && railFrame
              ? {
                  id,
                  artwork,
                  catalogParam,
                  frame,
                  rail: railFrame,
                }
              : undefined
          }),
        ),
      ])
      if (!focused.current || version !== revision.current || !visibleViewport) return

      const dockHeight = PLAYER_HEIGHT + (TAB_HEIGHT + DOCK_GAP) * (1 - dockProgress.get())
      const dockTop = height - Math.max(insets.bottom, 12) - DOCK_BOTTOM - dockHeight
      const visibleAlbums = rankVisibleAlbums(
        albums.filter((album) => album !== undefined),
        {
          ...visibleViewport,
          height: Math.max(0, Math.min(visibleViewport.height, dockTop - visibleViewport.y)),
        },
      )
      ranked.current = visibleAlbums
      if (visibleAlbums[0]) prefetchDetail(visibleAlbums[0])
      queueArtwork()
    },
    [
      dockProgress,
      height,
      insets.bottom,
      prefetchDetail,
      queueArtwork,
    ],
  )

  const refresh = useCallback(() => {
    if (!focused.current) return
    clearQueue()
    const version = revision.current
    refreshTimer.current = setTimeout(() => void snapshot(version), 120)
  }, [
    clearQueue,
    snapshot,
  ])

  useFocusEffect(
    useCallback(() => {
      focused.current = true
      if (firstFocus.current) {
        firstFocus.current = false
        const album = initialHomeAlbum()
        if (album) prefetchDetail(album)
      }
      refresh()
      return () => {
        focused.current = false
        prefetchedId.current = undefined
        clearQueue()
      }
    }, [
      clearQueue,
      prefetchDetail,
      refresh,
    ]),
  )

  const registerRail = useCallback(
    (rail: Rail, view: Measurable | null) => {
      if (view) rails.current.set(rail, view)
      else rails.current.delete(rail)
      refresh()
    },
    [
      refresh,
    ],
  )

  const registerArtwork = useCallback(
    (rail: Rail, album: HomeAlbum, view: Measurable | null) => {
      const key = `${rail}:${album.id}`
      if (view)
        targets.current.set(key, {
          ...album,
          rail,
          view,
        })
      else targets.current.delete(key)
      refresh()
    },
    [
      refresh,
    ],
  )

  const context = useMemo(
    () => ({
      refresh,
      registerRail,
      registerArtwork,
    }),
    [
      refresh,
      registerRail,
      registerArtwork,
    ],
  )

  return (
    <HomeAlbumPreloadContext.Provider value={context}>
      <View ref={viewport} collapsable={false} className='flex-1' onLayout={refresh}>
        {children}
      </View>
    </HomeAlbumPreloadContext.Provider>
  )
}

export function useHomeAlbumVisibility(rail?: Rail) {
  const context = useContext(HomeAlbumPreloadContext)
  const railRef = useCallback(
    (view: Measurable | null) => {
      if (rail) context?.registerRail(rail, view)
    },
    [
      context,
      rail,
    ],
  )
  return {
    railRef,
    refresh: context?.refresh,
  }
}

export function useHomeAlbumArtwork(rail: Rail) {
  const { artworkRef, ...transition } = useCollectionArtwork()
  const context = useContext(HomeAlbumPreloadContext)
  const cache = useMemo(
    () => ({
      context,
      rail,
      refs: new Map<
        string,
        {
          artwork: ImageSourcePropType
          catalogParam?: string
          ref: (view: Measurable | null) => void
        }
      >(),
    }),
    [
      context,
      rail,
    ],
  )

  function homeArtworkRef(collection: Collection, artwork: ImageSourcePropType) {
    const transitionRef = artworkRef(collection)
    const activeContext = cache.context
    if (collection.kind !== 'album' || !activeContext) return transitionRef
    const cached = cache.refs.get(collection.id)
    if (cached?.artwork === artwork && cached.catalogParam === collection.catalogItem)
      return cached.ref

    const ref = (view: Measurable | null) => {
      transitionRef(view)
      activeContext.registerArtwork(
        cache.rail,
        {
          id: collection.id,
          artwork,
          catalogParam: collection.catalogItem,
          collectionView: collection.view,
        },
        view,
      )
    }
    cache.refs.set(collection.id, {
      artwork,
      catalogParam: collection.catalogItem,
      ref,
    })
    return ref
  }

  return {
    ...transition,
    artworkRef: homeArtworkRef,
  }
}
