import { Ionicons } from '@expo/vector-icons'
import MaskedView from '@react-native-masked-view/masked-view'
import {
  type ComponentRef,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewProps,
} from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import type { LyricsHooks } from '@/api/Lyrics/Lyrics.Hooks'
import { activeLyricIndex } from '@/api/Lyrics/Lyrics.Parser'
import type { TimedLyric } from '@/api/Lyrics/Lyrics.Schemas'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'

const foreground = '#ffffff'
const secondary = Colors.onPrimaryMuted
const FADE_HEIGHT = 28

// MaskedView's declarations reference the removed React Native NativeMethods type.
const LyricsMask = MaskedView as unknown as ComponentType<
  ViewProps & {
    maskElement: ReactElement
  }
>

function FadedLyrics({ children }: { children: ReactNode }) {
  return (
    <LyricsMask
      style={styles.scroll}
      maskElement={
        <View style={styles.scroll}>
          <View style={styles.topFade} />
          <View style={styles.maskCenter} />
          <View style={styles.bottomFade} />
        </View>
      }
    >
      {children}
    </LyricsMask>
  )
}

function LyricsSource({ source }: { source: string }) {
  return (
    <Text className='mt-[16px] font-inter-regular text-[12px]' style={styles.secondary}>
      Por: {source}
    </Text>
  )
}

function SyncedLyrics({
  track,
  lines,
  source,
  following,
  onFollowingChange,
}: {
  track: PlayerTrack
  lines: TimedLyric[]
  source: string
  following: boolean
  onFollowingChange: (following: boolean) => void
}) {
  const activeIndex = usePlayerStore((state) => activeLyricIndex(lines, state.positionMs))
  const playbackId = usePlayerStore((state) => state.playbackId)
  const seek = usePlayerStore((state) => state.seek)
  const durationMs = usePlayerStore((state) => state.durationMs)
  const reducedMotion = useReducedMotion()
  const [height, setHeight] = useState(0)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const layouts = useRef(
    new Map<
      number,
      {
        y: number
        height: number
      }
    >(),
  )
  const centerLine = useCallback(
    (index: number) => {
      if (!following || !height) return
      if (index < 0) {
        scroll.current?.scrollTo({
          y: 0,
          animated: !reducedMotion,
        })
        return
      }
      const layout = layouts.current.get(index)
      if (layout) {
        scroll.current?.scrollTo({
          y: Math.max(0, layout.y + layout.height / 2 - height / 2),
          animated: !reducedMotion,
        })
      }
    },
    [
      following,
      height,
      reducedMotion,
    ],
  )

  useEffect(() => {
    centerLine(activeIndex)
  }, [
    activeIndex,
    centerLine,
  ])

  return (
    <FadedLyrics>
      <ScrollView
        ref={scroll}
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        onScrollBeginDrag={() => onFollowingChange(false)}
        contentContainerStyle={{
          paddingVertical: Math.max(FADE_HEIGHT, height / 2 - 24),
        }}
      >
        {lines.map((line, index) => (
          <Pressable
            key={`${line.startMs}:${index}`}
            style={styles.line}
            onLayout={(event) => {
              const { y, height: lineHeight } = event.nativeEvent.layout
              layouts.current.set(index, {
                y,
                height: lineHeight,
              })
              if (index === activeIndex) centerLine(index)
            }}
            accessibilityRole='button'
            accessibilityLabel={line.text || 'Pausa instrumental'}
            accessibilityState={{
              selected: index === activeIndex,
              disabled: !durationMs,
            }}
            disabled={!durationMs}
            onPress={() => {
              seek(track.id, line.startMs, playbackId)
              onFollowingChange(true)
            }}
          >
            <Text
              className='font-inter-bold text-[24px] leading-[32px]'
              style={{
                color: index === activeIndex ? foreground : secondary,
              }}
            >
              {line.text || '♪'}
            </Text>
          </Pressable>
        ))}
        <LyricsSource source={source} />
      </ScrollView>
    </FadedLyrics>
  )
}

export function PlayerLyrics({
  track,
  query,
  following,
  onFollowingChange,
}: {
  track: PlayerTrack
  query: ReturnType<typeof LyricsHooks.useLyrics>
  following: boolean
  onFollowingChange: (following: boolean) => void
}) {
  const lyrics = query.data

  return (
    <View className='flex-1 min-h-0 gap-[8px]'>
      {query.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={foreground} />
          <Text style={styles.secondary} className='font-inter-regular text-[13px]'>
            Buscando letra…
          </Text>
        </View>
      ) : query.isError && !lyrics ? (
        <View style={styles.center}>
          <Text style={styles.secondary} className='text-center font-inter-medium text-[14px]'>
            No se pudo cargar la letra.
          </Text>
          <Pressable
            style={[
              GlossyStyles.translucentButton,
              styles.retry,
            ]}
            accessibilityRole='button'
            onPress={() => void query.refetch()}
          >
            <Text className='font-inter-medium text-[13px]' style={styles.foreground}>
              Reintentar
            </Text>
          </Pressable>
        </View>
      ) : lyrics?.kind === 'synced' ? (
        <SyncedLyrics
          track={track}
          lines={lyrics.lines}
          source={lyrics.source}
          following={following}
          onFollowingChange={onFollowingChange}
        />
      ) : lyrics?.kind === 'plain' ? (
        <FadedLyrics>
          <ScrollView
            style={styles.scroll}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.plainContent}
          >
            <Text className='font-inter-regular text-[12px] mb-[12px]' style={styles.secondary}>
              Letra sin sincronización
            </Text>
            <Text
              className='font-inter-semibold text-[22px] leading-[32px]'
              style={styles.foreground}
            >
              {lyrics.text}
            </Text>
            <LyricsSource source={lyrics.source} />
          </ScrollView>
        </FadedLyrics>
      ) : (
        <View style={styles.center}>
          <Ionicons name='musical-notes-outline' size={32} color={secondary} />
          <Text style={styles.secondary} className='text-center font-inter-medium text-[14px]'>
            {lyrics?.kind === 'instrumental' ? 'Canción instrumental' : 'Letras no disponibles.'}
          </Text>
          {lyrics && <LyricsSource source={lyrics.source} />}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  foreground: {
    color: foreground,
  },
  secondary: {
    color: secondary,
  },
  scroll: {
    flex: 1,
    minHeight: 0,
  },
  line: {
    paddingVertical: 8,
    minHeight: 48,
    justifyContent: 'center',
  },
  topFade: {
    height: FADE_HEIGHT,
    backgroundImage: 'linear-gradient(to bottom, transparent 0%, #000000 100%)',
  },
  maskCenter: {
    flex: 1,
    backgroundColor: '#000000',
  },
  bottomFade: {
    height: FADE_HEIGHT,
    backgroundImage: 'linear-gradient(to bottom, #000000 0%, transparent 100%)',
  },
  plainContent: {
    paddingVertical: FADE_HEIGHT,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  retry: {
    minHeight: 44,
    borderRadius: 22,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
})
