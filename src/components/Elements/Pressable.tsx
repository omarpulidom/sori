import { cssInterop } from 'nativewind'
import { Pressable as GesturePressable } from 'react-native-gesture-handler'

export const Pressable = cssInterop(GesturePressable, {
  className: 'style',
})
