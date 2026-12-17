import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ExampleHooks } from '@/api/Example/Example.Hooks'

export default function HomeScreen() {
  const example = ExampleHooks.useExample({
    enabled: false,
  })

  return (
    <SafeAreaView className='flex-1 items-center justify-center bg-white px-6'>
      <Text className='font-montserrat-bold text-4xl text-black'>Sori</Text>
      <View className='mt-6 items-center gap-3'>
        <Pressable
          accessibilityRole='button'
          className='rounded-xl bg-primary px-5 py-3 disabled:opacity-50'
          disabled={example.isFetching}
          onPress={() => void example.refetch()}
        >
          <Text className='font-montserrat-semibold text-white'>Consultar ejemplo</Text>
        </Pressable>
        {example.isFetching && <ActivityIndicator />}
        {example.isError && <Text>No se pudo obtener el ejemplo.</Text>}
        {example.data && <Text className='text-center'>{example.data.title}</Text>}
      </View>
    </SafeAreaView>
  )
}
