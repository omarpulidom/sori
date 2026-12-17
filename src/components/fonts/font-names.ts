import type { AppFontKeys } from './fonts'

export const AppFontNames = {
  Inter_100Thin: 'Inter_100Thin',
  Inter_100Thin_Italic: 'Inter_100Thin_Italic',
  Inter_200ExtraLight: 'Inter_200ExtraLight',
  Inter_200ExtraLight_Italic: 'Inter_200ExtraLight_Italic',
  Inter_300Light: 'Inter_300Light',
  Inter_300Light_Italic: 'Inter_300Light_Italic',
  Inter_400Regular: 'Inter_400Regular',
  Inter_400Regular_Italic: 'Inter_400Regular_Italic',
  Inter_500Medium: 'Inter_500Medium',
  Inter_500Medium_Italic: 'Inter_500Medium_Italic',
  Inter_600SemiBold: 'Inter_600SemiBold',
  Inter_600SemiBold_Italic: 'Inter_600SemiBold_Italic',
  Inter_700Bold: 'Inter_700Bold',
  Inter_700Bold_Italic: 'Inter_700Bold_Italic',
  Inter_800ExtraBold: 'Inter_800ExtraBold',
  Inter_800ExtraBold_Italic: 'Inter_800ExtraBold_Italic',
  Inter_900Black: 'Inter_900Black',
  Inter_900Black_Italic: 'Inter_900Black_Italic',
} as const satisfies {
  [key in AppFontKeys]: AppFontKeys
}
