import { Ionicons } from '@expo/vector-icons'
import { LegendList, type LegendListRef } from '@legendapp/list/react-native'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import type { LyricsHooks } from '@/api/Lyrics/Lyrics.Hooks'
import { activeLyricIndex, lyricSeekPosition } from '@/api/Lyrics/Lyrics.Parser'
import type { TimedLyric } from '@/api/Lyrics/Lyrics.Schemas'
import { Colors } from '@/components/colors'
import { ScrollEdgeMask } from '@/components/Elements/ScrollEdgeMask'
import { GlossyStyles } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'

const foreground = '#ffffff'
const secondary = Colors.onPrimaryMuted
const FADE_HEIGHT = 52
const SYNCED_ROW_HEIGHT = 54

function LyricsSource({ source }: { source: string }) {
  const t = useTranslation()
  return (
    <Text className='mt-[16px] font-inter-regular text-[12px]' style={styles.secondary}>
      {t('Por: {source}', {
        source,
      })}
    </Text>
  )
}

function SyncedLyrics({
  track,
  lines,
  source,
  offsetMs,
  following,
  onFollowingChange,
}: {
  track: PlayerTrack
  lines: TimedLyric[]
  source: string
  offsetMs: number
  following: boolean
  onFollowingChange: (following: boolean) => void
}) {
  const t = useTranslation()

  const activeIndex = usePlayerStore((state) => activeLyricIndex(lines, state.positionMs, offsetMs))
  const playbackId = usePlayerStore((state) => state.playbackId)
  const seek = usePlayerStore((state) => state.seek)
  const durationMs = usePlayerStore((state) => state.durationMs)
  const reducedMotion = useReducedMotion()
  const [height, setHeight] = useState(0)
  const scroll = useRef<LegendListRef>(null)
  useEffect(() => {
    if (!following || !height || !lines.length || !scroll.current) return
    const animated = !reducedMotion
    const position =
      activeIndex < 0
        ? scroll.current.scrollToOffset({
            offset: 0,
            animated,
          })
        : scroll.current.scrollToIndex({
            index: activeIndex,
            viewPosition: 0.5,
            animated,
          })
    void position.catch(() => undefined)
  }, [
    activeIndex,
    following,
    height,
    lines,
    reducedMotion,
  ])

  return (
    <ScrollEdgeMask fadeHeight={FADE_HEIGHT}>
      <LegendList
        ref={scroll}
        style={styles.scroll}
        data={lines}
        keyExtractor={(line, index) => `${line.startMs}:${index}`}
        estimatedItemSize={SYNCED_ROW_HEIGHT}
        experimental_hideItemsUntilMeasured
        maintainVisibleContentPosition={false}
        extraData={`${activeIndex}:${durationMs}:${playbackId}:${offsetMs}`}
        showsVerticalScrollIndicator={false}
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        onScrollBeginDrag={() => onFollowingChange(false)}
        contentContainerStyle={{
          paddingVertical: Math.max(FADE_HEIGHT, (height - SYNCED_ROW_HEIGHT) / 2),
        }}
        ListFooterComponent={<LyricsSource source={source} />}
        renderItem={({ item: line, index }) => (
          <Pressable
            style={styles.line}
            accessibilityRole='button'
            accessibilityLabel={line.text || t('Pausa instrumental')}
            accessibilityState={{
              selected: index === activeIndex,
              disabled: !durationMs,
            }}
            disabled={!durationMs}
            onPress={() => {
              seek(track.id, lyricSeekPosition(line, offsetMs, durationMs), playbackId)
              onFollowingChange(true)
            }}
          >
            <Text
              className='font-inter-bold text-[30px] leading-[38px]'
              style={{
                color: index === activeIndex ? foreground : secondary,
              }}
            >
              {line.text || '♪'}
            </Text>
          </Pressable>
        )}
      />
    </ScrollEdgeMask>
  )
}

export function PlayerLyrics({
  track,
  query,
  offsetMs,
  following,
  onFollowingChange,
}: {
  track: PlayerTrack
  query: ReturnType<typeof LyricsHooks.useLyrics>
  offsetMs: number
  following: boolean
  onFollowingChange: (following: boolean) => void
}) {
  const t = useTranslation()

  const lyrics = query.data

  return (
    <View className='flex-1 min-h-0 gap-[8px]'>
      {query.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={foreground} />
          <Text style={styles.secondary} className='font-inter-regular text-[13px]'>
            {t('Buscando letra…')}
          </Text>
        </View>
      ) : query.isError && !lyrics ? (
        <View style={styles.center}>
          <Text style={styles.secondary} className='text-center font-inter-medium text-[14px]'>
            {t('No se pudo cargar la letra.')}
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
              {t('Reintentar')}
            </Text>
          </Pressable>
        </View>
      ) : lyrics?.kind === 'synced' ? (
        <SyncedLyrics
          track={track}
          lines={lyrics.lines}
          source={lyrics.source}
          offsetMs={offsetMs}
          following={following}
          onFollowingChange={onFollowingChange}
        />
      ) : lyrics?.kind === 'plain' ? (
        <ScrollEdgeMask fadeHeight={FADE_HEIGHT}>
          <ScrollView
            style={styles.scroll}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.plainContent}
          >
            <Text
              className='font-inter-semibold text-[28px] leading-[38px]'
              style={styles.foreground}
            >
              {lyrics.text}
            </Text>
            <LyricsSource source={lyrics.source} />
          </ScrollView>
        </ScrollEdgeMask>
      ) : (
        <View style={styles.center}>
          <Ionicons name='musical-notes-outline' size={32} color={secondary} />
          <Text style={styles.secondary} className='text-center font-inter-medium text-[14px]'>
            {lyrics?.kind === 'instrumental'
              ? t('Canción instrumental')
              : t('Letras no disponibles.')}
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
    minHeight: SYNCED_ROW_HEIGHT,
    justifyContent: 'center',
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
