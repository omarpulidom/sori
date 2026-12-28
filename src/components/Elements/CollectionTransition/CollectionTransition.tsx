import { router } from 'expo-router'
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { type ImageSourcePropType, StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import { Artwork as CachedArtwork, preloadArtwork } from '@/components/Elements/Artwork/Artwork'

export type Collection = {
  kind: 'album' | 'artist' | 'playlist'
  id: string
  catalogItem?: string
  view?: 'library'
  cacheDetail?: '1'
}
type Rect = {
  x: number
  y: number
  width: number
  height: number
}
type Measurable = {
  measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => void
}

type ArtworkAppearance = {
  radius: number
  borderWidth?: number
  crossfadeToDestination?: boolean
}

type Artwork = ArtworkAppearance & {
  rect: Rect
  source: ImageSourcePropType
}
type Transition = {
  token: number
  collection: Collection
  sourceNode: Measurable
  from: Artwork
  to?: Artwork
}

function collectionKey(collection: Collection) {
  return `${collection.kind}:${collection.id}`
}

function measureArtwork(root: Measurable, node: Measurable, onMeasure: (rect: Rect) => void) {
  let origin: Pick<Rect, 'x' | 'y'> | undefined
  let frame: Rect | undefined

  function report() {
    if (!origin || !frame) return
    onMeasure({
      x: frame.x - origin.x,
      y: frame.y - origin.y,
      width: frame.width,
      height: frame.height,
    })
  }

  root.measureInWindow((x, y) => {
    origin = {
      x,
      y,
    }
    report()
  })
  node.measureInWindow((x, y, width, height) => {
    if (width > 0 && height > 0) {
      frame = {
        x,
        y,
        width,
        height,
      }
      report()
    }
  })
}

type TransitionContextValue = {
  activeKey: string | null
  handoffOpacity: SharedValue<number>
  movingSource: Measurable | null
  movingKey: string | null
  open: (
    collection: Collection,
    source: ImageSourcePropType | undefined,
    radius: number,
    node?: Measurable,
  ) => void
  arrive: (
    key: string,
    source: ImageSourcePropType,
    node: Measurable,
    appearance?: ArtworkAppearance,
  ) => void
  markBannerReady: (key: string) => void
  cancel: (key: string) => void
}

const TransitionContext = createContext<Pick<
  TransitionContextValue,
  'activeKey' | 'handoffOpacity' | 'arrive' | 'markBannerReady' | 'cancel'
> | null>(null)
const ArtworkContext = createContext<Pick<
  TransitionContextValue,
  'open' | 'movingSource' | 'movingKey'
> | null>(null)
const ARTWORK_SIZE = 192
const BANNER_HANDOFF_START = 0.7
export const COLLECTION_ARTWORK_FADE = `linear-gradient(to bottom, ${Colors.background}00 68%, ${Colors.background}0f 74%, ${Colors.background}33 80%, ${Colors.background}6e 86%, ${Colors.background}b5 92%, ${Colors.background}e3 96%, ${Colors.background}fa 99%, ${Colors.background} 100%)`

function ArtworkTransition({
  transition,
  progress,
  handoffOpacity,
  bannerReady,
  onReady,
  onComplete,
}: {
  transition: Transition
  progress: SharedValue<number>
  handoffOpacity: SharedValue<number>
  bannerReady: SharedValue<boolean>
  onReady: (token: number) => void
  onComplete: (token: number) => void
}) {
  const { from, to, token } = transition
  const crossfadeToBanner = to?.crossfadeToDestination === true
  const differentArtwork = !!to && from.source !== to.source

  useEffect(() => {
    if (!to) return
    progress.value = withTiming(
      1,
      {
        duration: crossfadeToBanner ? 120 : 160,
        easing: Easing.out(Easing.cubic),
      },
      (finished) => {
        if (finished && !crossfadeToBanner) scheduleOnRN(onComplete, token)
      },
    )
  }, [
    to,
    crossfadeToBanner,
    progress,
    token,
    onComplete,
  ])

  useAnimatedReaction(
    () => crossfadeToBanner && progress.value >= BANNER_HANDOFF_START && bannerReady.value,
    (canCrossfade, previous) => {
      if (!canCrossfade || previous) return
      handoffOpacity.value = withTiming(
        1,
        {
          duration: 80,
        },
        (finished) => {
          if (finished) scheduleOnRN(onComplete, token)
        },
      )
    },
  )

  const artworkStyle = useAnimatedStyle(() => {
    const end = to ?? from
    const value = progress.value
    const width = from.rect.width + (end.rect.width - from.rect.width) * value
    const height = from.rect.height + (end.rect.height - from.rect.height) * value
    const scaleX = width / ARTWORK_SIZE
    const scaleY = height / ARTWORK_SIZE
    const radius = from.radius + (end.radius - from.radius) * value
    const scale = Math.min(scaleX, scaleY)

    return {
      opacity: crossfadeToBanner ? 1 - handoffOpacity.value : 1,
      borderRadius: radius / scale,
      ...(!crossfadeToBanner && {
        borderWidth: ((end.borderWidth ?? 2) * value) / scale,
      }),
      transform: [
        {
          translateX: from.rect.x + (end.rect.x - from.rect.x) * value,
        },
        {
          translateY: from.rect.y + (end.rect.y - from.rect.y) * value,
        },
        {
          scaleX,
        },
        {
          scaleY,
        },
      ],
    }
  })
  const artworkCropStyle = useAnimatedStyle(() => {
    if (!to?.crossfadeToDestination) return {}

    const value = progress.value
    const width = from.rect.width + (to.rect.width - from.rect.width) * value
    const height = from.rect.height + (to.rect.height - from.rect.height) * value
    // Counteract the non-uniform scaling of the flight frame so the image stays proportional.
    return {
      transform: [
        {
          scaleX: Math.max(1, height / width),
        },
        {
          scaleY: Math.max(1, width / height),
        },
      ],
    }
  })
  const destinationStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, (progress.value - 0.4) / 0.6)),
  }))
  const bannerFadeStyle = useAnimatedStyle(() => ({
    opacity: Math.max(
      0,
      Math.min(1, (progress.value - BANNER_HANDOFF_START) / (1 - BANNER_HANDOFF_START)),
    ),
  }))

  return (
    <View pointerEvents='none' style={styles.overlay}>
      <Animated.View
        style={[
          styles.artwork,
          artworkStyle,
        ]}
      >
        <Animated.View
          style={[
            styles.image,
            artworkCropStyle,
          ]}
        >
          <CachedArtwork
            source={from.source}
            size={ARTWORK_SIZE}
            resizeMode='cover'
            style={styles.image}
            onLoad={() => onReady(token)}
          />
          {differentArtwork && to && (
            <Animated.View
              style={[
                styles.image,
                destinationStyle,
              ]}
            >
              <CachedArtwork
                source={to.source}
                size={ARTWORK_SIZE}
                resizeMode='cover'
                style={styles.image}
              />
            </Animated.View>
          )}
        </Animated.View>
        {crossfadeToBanner && (
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              styles.bannerFade,
              bannerFadeStyle,
            ]}
          />
        )}
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 1000,
  },
  artwork: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: ARTWORK_SIZE,
    height: ARTWORK_SIZE,
    transformOrigin: 'left top',
    overflow: 'hidden',
    backgroundColor: Colors.surface,
    borderColor: '#ffffff',
  },
  image: {
    ...StyleSheet.absoluteFill,
    width: '100%',
    height: '100%',
  },
  bannerFade: {
    backgroundImage: COLLECTION_ARTWORK_FADE,
  },
})

export function CollectionTransitionProvider({ children }: { children: ReactNode }) {
  const root = useRef<ComponentRef<typeof View>>(null)
  const reducedMotion = useReducedMotion()
  const progress = useSharedValue(0)
  const handoffOpacity = useSharedValue(0)
  const bannerReady = useSharedValue(false)
  const [transition, setTransition] = useState<Transition | null>(null)
  const current = useRef<Transition | null>(null)
  const nextToken = useRef(0)
  const pending = useRef<number | null>(null)
  const navigated = useRef<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(
    () => () => {
      clearTimeout(timer.current)
      pending.current = null
      current.current = null
    },
    [],
  )

  const finish = useCallback((token: number) => {
    if (pending.current !== token) return
    clearTimeout(timer.current)
    pending.current = null
    current.current = null
    setTransition(null)
  }, [])

  const navigate = useCallback(
    (token: number) => {
      const flight = current.current
      if (flight?.token !== token || navigated.current === token) return
      navigated.current = token
      clearTimeout(timer.current)
      router.push({
        pathname: '/collection',
        params: flight.collection,
      })
      timer.current = setTimeout(() => finish(token), 1100)
    },
    [
      finish,
    ],
  )

  const open = useCallback(
    (
      collection: Collection,
      source: ImageSourcePropType | undefined,
      radius: number,
      node?: Measurable,
    ) => {
      if (pending.current !== null) return
      const rootNode = root.current
      if (reducedMotion || !node || !rootNode || source === undefined) {
        router.push({
          pathname: '/collection',
          params: collection,
        })
        return
      }

      const isAlbum = collection.kind === 'album'
      if (!isAlbum) preloadArtwork(source)
      const token = ++nextToken.current
      pending.current = token
      timer.current = setTimeout(
        () => {
          if (pending.current !== token) return
          finish(token)
          router.push({
            pathname: '/collection',
            params: collection,
          })
        },
        isAlbum ? 48 : 150,
      )

      measureArtwork(rootNode, node, (rect) => {
        if (pending.current !== token) return
        clearTimeout(timer.current)
        const flight = {
          token,
          collection,
          sourceNode: node,
          from: {
            rect,
            source,
            radius,
          },
        }
        progress.value = 0
        handoffOpacity.value = 0
        bannerReady.value = false
        current.current = flight
        setTransition(flight)
        if (isAlbum) navigate(token)
        else timer.current = setTimeout(() => navigate(token), 40)
      })
    },
    [
      reducedMotion,
      finish,
      navigate,
      progress,
      handoffOpacity,
      bannerReady,
    ],
  )

  const markBannerReady = useCallback(
    (key: string) => {
      const flight = current.current
      if (flight && collectionKey(flight.collection) === key) bannerReady.value = true
    },
    [
      bannerReady,
    ],
  )

  const arrive = useCallback(
    (
      key: string,
      source: ImageSourcePropType,
      node: Measurable,
      appearance?: ArtworkAppearance,
    ) => {
      const flight = current.current
      const rootNode = root.current
      if (!flight || !rootNode || flight.to || collectionKey(flight.collection) !== key) return
      measureArtwork(rootNode, node, (rect) => {
        if (current.current?.token !== flight.token || current.current.to) return
        const landed = {
          ...flight,
          to: {
            rect,
            source,
            radius: appearance?.radius ?? Math.min(rect.width, rect.height) / 2,
            borderWidth: appearance?.borderWidth ?? 2,
            crossfadeToDestination: appearance?.crossfadeToDestination,
          },
        }
        current.current = landed
        setTransition(landed)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => finish(flight.token), 900)
      })
    },
    [
      finish,
    ],
  )

  const cancel = useCallback(
    (key: string) => {
      const flight = current.current
      if (flight && collectionKey(flight.collection) === key) finish(flight.token)
    },
    [
      finish,
    ],
  )

  const activeKey = transition ? collectionKey(transition.collection) : null
  const movingSource = transition?.to ? transition.sourceNode : null
  const movingKey = transition?.to ? collectionKey(transition.collection) : null
  const context = useMemo(
    () => ({
      activeKey,
      handoffOpacity,
      arrive,
      markBannerReady,
      cancel,
    }),
    [
      activeKey,
      handoffOpacity,
      arrive,
      markBannerReady,
      cancel,
    ],
  )
  const artworkContext = useMemo(
    () => ({
      movingSource,
      movingKey,
      open,
    }),
    [
      movingSource,
      movingKey,
      open,
    ],
  )

  return (
    <TransitionContext.Provider value={context}>
      <ArtworkContext.Provider value={artworkContext}>
        <View ref={root} collapsable={false} style={styles.root}>
          {children}
          {transition && (
            <ArtworkTransition
              key={transition.token}
              transition={transition}
              progress={progress}
              handoffOpacity={handoffOpacity}
              bannerReady={bannerReady}
              onReady={navigate}
              onComplete={finish}
            />
          )}
        </View>
      </ArtworkContext.Provider>
    </TransitionContext.Provider>
  )
}

export function useCollectionTransition() {
  const transition = useContext(TransitionContext)
  if (!transition) throw new Error('Collection transition requires its provider')
  return transition
}

export function useCollectionArtwork() {
  const context = useContext(ArtworkContext)
  if (!context) throw new Error('Collection artwork requires its provider')
  const { open, movingSource, movingKey } = context
  const nodes = useRef(new Map<string, Measurable>())

  const refs = useRef(new Map<string, (node: Measurable | null) => void>())

  const artworkRef = useCallback((collection: Collection) => {
    const key = collectionKey(collection)
    let callback = refs.current.get(key)
    if (!callback) {
      callback = (node) => {
        if (node) nodes.current.set(key, node)
        else nodes.current.delete(key)
      }
      refs.current.set(key, callback)
    }
    return callback
  }, [])

  const openCollection = useCallback(
    (collection: Collection, source: ImageSourcePropType | undefined, radius: number) => {
      open(collection, source, radius, nodes.current.get(collectionKey(collection)))
    },
    [
      open,
    ],
  )

  const isArtworkHidden = useCallback(
    (collection: Collection) => {
      return (
        movingSource !== null &&
        movingKey === collectionKey(collection) &&
        nodes.current.get(movingKey) === movingSource
      )
    },
    [
      movingSource,
      movingKey,
    ],
  )

  return {
    artworkRef,
    openCollection,
    isArtworkHidden,
  }
}
