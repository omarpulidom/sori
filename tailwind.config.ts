import type { Config } from 'tailwindcss'
import { Colors } from './src/components/colors'
import { AppFontNames } from './src/components/fonts/font-names'

const config: Config = {
  content: [
    './src/app/**/*.{js,ts,tsx}',
    './src/components/**/*.{js,ts,tsx}',
  ],

  presets: [
    require('nativewind/preset'),
  ],
  theme: {
    extend: {
      colors: Colors,
      fontFamily: {
        inter: [
          AppFontNames.Inter_500Medium,
        ],
        'inter-thin': [
          AppFontNames.Inter_100Thin,
        ],
        'inter-extralight': [
          AppFontNames.Inter_200ExtraLight,
        ],
        'inter-light': [
          AppFontNames.Inter_300Light,
        ],
        'inter-regular': [
          AppFontNames.Inter_400Regular,
        ],
        'inter-medium': [
          AppFontNames.Inter_500Medium,
        ],
        'inter-semibold': [
          AppFontNames.Inter_600SemiBold,
        ],
        'inter-bold': [
          AppFontNames.Inter_700Bold,
        ],
        'inter-extrabold': [
          AppFontNames.Inter_800ExtraBold,
        ],
        'inter-black': [
          AppFontNames.Inter_900Black,
        ],

        sans: [
          AppFontNames.Inter_500Medium,
          'sans-serif',
        ],
        mono: [
          AppFontNames.Inter_500Medium,
          'monospace',
        ],
        primary: [
          AppFontNames.Inter_500Medium,
          'sans-serif',
        ],
        secondary: [
          AppFontNames.Inter_500Medium,
          'sans-serif',
        ],
      },
    },
  },

  plugins: [],
}

export default config
