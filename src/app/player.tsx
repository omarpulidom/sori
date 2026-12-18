import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { Pressable, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlayerStore } from '@/store/player'

export default function PlayerScreen() {
  const track = usePlayerStore((state) => state.queue[state.trackIndex])
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const previous = usePlayerStore((state) => state.previous)
  const next = usePlayerStore((state) => state.next)

  return (
    <SafeAreaView className='flex-1 bg-background px-[24px]'>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel='Cerrar reproductor'
        onPress={() => router.back()}
        className='w-[44px] h-[44px] self-center items-center justify-center rounded-full'
        style={GlossyStyles.button}
      >
        <Ionicons name='chevron-down' size={28} color={Colors.primary} />
      </Pressable>
      <View className='flex-1 items-center justify-center gap-[28px]'>
        <Artwork
          source={track.artwork}
          size={390}
          className='w-full max-w-[390px] aspect-square rounded-[7px]'
          style={{
            boxShadow: `0px 7px 20px ${Colors.shadowStrong}`,
          }}
        />
        <View className='items-center gap-[6px]'>
          <Text className='font-inter-semibold text-[25px] text-primary text-center'>
            {track.title}
          </Text>
          <Text className='font-inter-regular text-[15px] text-muted'>{track.artist}</Text>
        </View>
        <View className='flex-row items-center gap-[27px]'>
          <Pressable
            className='w-[48px] h-[48px] rounded-full items-center justify-center'
            style={GlossyStyles.button}
            accessibilityRole='button'
            accessibilityLabel='Anterior'
            onPress={previous}
          >
            <Ionicons name='play-skip-back' size={28} color={Colors.primary} />
          </Pressable>
          <Pressable
            className='w-[72px] h-[72px] rounded-full items-center justify-center'
            style={GlossyStyles.darkButton}
            accessibilityRole='button'
            accessibilityLabel={isPlaying ? 'Pausar' : 'Reproducir'}
            onPress={togglePlaying}
          >
            <Ionicons name={isPlaying ? 'pause' : 'play'} size={33} color={Colors.onPrimary} />
          </Pressable>
          <Pressable
            className='w-[48px] h-[48px] rounded-full items-center justify-center'
            style={GlossyStyles.button}
            accessibilityRole='button'
            accessibilityLabel='Siguiente'
            onPress={next}
          >
            <Ionicons name='play-skip-forward' size={28} color={Colors.primary} />
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  )
}
