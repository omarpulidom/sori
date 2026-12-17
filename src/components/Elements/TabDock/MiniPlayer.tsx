import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import type { ComponentProps } from 'react'
import { Image, Pressable, Text, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlayerStore } from '@/store/player'

export function MiniPlayer({
  nextStyle,
  nextHidden = false,
}: {
  nextStyle?: ComponentProps<typeof Animated.View>['style']
  nextHidden?: boolean
}) {
  const track = usePlayerStore((state) => state.queue[state.trackIndex])
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const next = usePlayerStore((state) => state.next)

  return (
    <View
      className='flex-1 rounded-full flex-row items-center px-[8px]'
      style={GlossyStyles.darkSurface}
    >
      <Pressable
        className='flex-1 flex-row items-center gap-[9px] min-w-0'
        accessibilityRole='button'
        accessibilityLabel={`Abrir reproductor, ${track.title}, ${track.artist}`}
        onPress={() => router.push('/player')}
      >
        <Image source={track.artwork} className='w-[40px] h-[40px] rounded-[8px] bg-darkBorder' />
        <View className='flex-1 min-w-0 gap-[2px]'>
          <Text numberOfLines={1} className='font-inter-semibold text-[13px] text-onPrimary'>
            {track.title}
          </Text>
          <Text numberOfLines={1} className='font-inter-regular text-[11px] text-onPrimaryMuted'>
            {track.artist}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={isPlaying ? 'Pausar' : 'Reproducir'}
        onPress={togglePlaying}
        className='w-[40px] h-[44px] items-center justify-center'
      >
        <View
          className='w-[34px] h-[34px] rounded-full items-center justify-center'
          style={GlossyStyles.darkButton}
        >
          <Ionicons name={isPlaying ? 'pause' : 'play'} color={Colors.onPrimary} size={22} />
        </View>
      </Pressable>
      <Animated.View
        style={[
          {
            overflow: 'hidden',
          },
          nextStyle,
        ]}
        pointerEvents={nextHidden ? 'none' : 'auto'}
        accessibilityElementsHidden={nextHidden}
        importantForAccessibility={nextHidden ? 'no-hide-descendants' : 'auto'}
      >
        <Pressable
          accessibilityRole='button'
          accessibilityLabel='Siguiente'
          onPress={next}
          className='w-[40px] h-[44px] items-center justify-center'
        >
          <View
            className='w-[34px] h-[34px] rounded-full items-center justify-center'
            style={GlossyStyles.darkButton}
          >
            <Ionicons name='play-skip-forward' color={Colors.onPrimary} size={20} />
          </View>
        </Pressable>
      </Animated.View>
    </View>
  )
}
