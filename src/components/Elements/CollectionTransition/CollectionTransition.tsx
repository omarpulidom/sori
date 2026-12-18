import { router } from 'expo-router'
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import { Image, type ImageSourcePropType, StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'

export type Collection = {
  kind: 'album' | 'artist' | 'playlist'
  id: string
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

type Artwork = {
  rect: Rect
  source: ImageSourcePropType
  radius: number
  borderWidth?: number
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
  root.measureInWindow((rootX, rootY) => {
    node.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0)
        onMeasure({
          x: x - rootX,
          y: y - rootY,
          width,
          height,
        })
    })
  })
}

type TransitionContextValue = {
  activeKey: string | null
  movingSource: Measurable | null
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
    appearance?: {
      radius: number
      borderWidth: number
    },
  ) => void
  cancel: (key: string) => void
}

const TransitionContext = createContext<TransitionContextValue | null>(null)
const ARTWORK_SIZE = 192

function ArtworkTransition({
  transition,
  onReady,
  onComplete,
}: {
  transition: Transition
  onReady: (token: number) => void
  onComplete: (token: number) => void
}) {
  const { from, to, token } = transition
  const progress = useSharedValue(0)
  const differentArtwork = !!to && from.source !== to.source

  useEffect(() => {
    if (!to) return
    progress.value = withTiming(
      1,
      {
        duration: 160,
        easing: Easing.out(Easing.cubic),
      },
      (finished) => {
        if (finished) scheduleOnRN(onComplete, token)
      },
    )
  }, [
    to,
    progress,
    token,
    onComplete,
  ])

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
      left: from.rect.x + (end.rect.x - from.rect.x) * value,
      top: from.rect.y + (end.rect.y - from.rect.y) * value,
      borderRadius: radius / scale,
      borderWidth: ((end.borderWidth ?? 2) * value) / scale,
      transform: [
        {
          scaleX,
        },
        {
          scaleY,
        },
      ],
    }
  })
  const destinationStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, (progress.value - 0.4) / 0.6)),
  }))

  return (
    <View pointerEvents='none' style={styles.overlay}>
      <Animated.View
        style={[
          styles.artwork,
          artworkStyle,
        ]}
      >
        <Image
          source={from.source}
          resizeMode='cover'
          style={styles.image}
          onLoad={() => onReady(token)}
        />
        {differentArtwork && to && (
          <Animated.Image
            source={to.source}
            resizeMode='cover'
            style={[
              styles.image,
              destinationStyle,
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
})

export function CollectionTransitionProvider({ children }: { children: ReactNode }) {
  const root = useRef<ComponentRef<typeof View>>(null)
  const reducedMotion = useReducedMotion()
  const [transition, setTransition] = useState<Transition | null>(null)
  const current = useRef<Transition | null>(null)
  const nextToken = useRef(0)
  const pending = useRef<number | null>(null)
  const navigated = useRef<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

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

  function open(
    collection: Collection,
    source: ImageSourcePropType | undefined,
    radius: number,
    node?: Measurable,
  ) {
    if (pending.current !== null) return
    const rootNode = root.current
    if (reducedMotion || !node || !rootNode || source === undefined) {
      router.push({
        pathname: '/collection',
        params: collection,
      })
      return
    }

    const token = ++nextToken.current
    pending.current = token
    timer.current = setTimeout(() => {
      if (pending.current !== token) return
      finish(token)
      router.push({
        pathname: '/collection',
        params: collection,
      })
    }, 150)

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
      current.current = flight
      setTransition(flight)
      timer.current = setTimeout(() => navigate(token), 40)
    })
  }

  const arrive = useCallback(
    (
      key: string,
      source: ImageSourcePropType,
      node: Measurable,
      appearance?: {
        radius: number
        borderWidth: number
      },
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

  return (
    <TransitionContext.Provider
      value={{
        activeKey: transition ? collectionKey(transition.collection) : null,
        movingSource: transition?.to ? transition.sourceNode : null,
        open,
        arrive,
        cancel,
      }}
    >
      <View ref={root} collapsable={false} style={styles.root}>
        {children}
        {transition && (
          <ArtworkTransition
            key={transition.token}
            transition={transition}
            onReady={navigate}
            onComplete={finish}
          />
        )}
      </View>
    </TransitionContext.Provider>
  )
}

export function useCollectionTransition() {
  const transition = useContext(TransitionContext)
  if (!transition) throw new Error('Collection transition requires its provider')
  return transition
}

export function useCollectionArtwork() {
  const { open, movingSource } = useCollectionTransition()
  const nodes = useRef(new Map<string, Measurable>())

  function artworkRef(collection: Collection) {
    const key = collectionKey(collection)
    return (node: Measurable | null) => {
      if (node) nodes.current.set(key, node)
      else nodes.current.delete(key)
    }
  }

  function openCollection(
    collection: Collection,
    source: ImageSourcePropType | undefined,
    radius: number,
  ) {
    open(collection, source, radius, nodes.current.get(collectionKey(collection)))
  }

  function isArtworkHidden(collection: Collection) {
    return movingSource !== null && nodes.current.get(collectionKey(collection)) === movingSource
  }

  return {
    artworkRef,
    openCollection,
    isArtworkHidden,
  }
}
