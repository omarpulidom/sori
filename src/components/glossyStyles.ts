import { StyleSheet } from 'react-native'
import { baseAppIconName, type ColoredAppIcon, useAppIcon } from '@/store/appIcon'
import { Colors } from './colors'

export const GlossyStyles = StyleSheet.create({
  surface: {
    backgroundColor: Colors.elevated,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.96)',
    backgroundImage: 'linear-gradient(to bottom, #ffffff 0%, #f1f4f9 42%, #fafbfd 100%)',
    boxShadow:
      '0px 5px 14px rgba(41, 55, 81, 0.10), 0px -2px 8px rgba(255, 255, 255, 0.92), inset 0px -1px 2px rgba(202, 214, 230, 0.24)',
  },
  button: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.96)',
    borderTopColor: '#dce3ed',
    backgroundImage: 'linear-gradient(to bottom, #e9edf3 0%, #f6f8fb 52%, #ffffff 100%)',
    boxShadow:
      '0px 2px 5px rgba(41, 55, 81, 0.10), inset 0px 1px 3px rgba(41, 55, 81, 0.10), inset 0px -1px 2px rgba(255, 255, 255, 0.95)',
  },
  selected: {
    backgroundColor: Colors.selected,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.9)',
    borderTopColor: '#d4dce8',
    backgroundImage: 'linear-gradient(to bottom, #dbe3ed 0%, #eaf0f7 48%, #f6f8fb 100%)',
    boxShadow:
      '0px 2px 5px rgba(41, 55, 81, 0.10), inset 0px 1px 3px rgba(41, 55, 81, 0.12), inset 0px -1px 2px rgba(255, 255, 255, 0.95)',
  },
  darkSurface: {
    backgroundColor: Colors.primary,
    borderWidth: 1,
    borderColor: '#343c4a',
    borderTopColor: '#596272',
    backgroundImage:
      'linear-gradient(to bottom, #333b49 0%, #252c39 30%, #181c27 70%, #202633 100%)',
    boxShadow:
      '0px 5px 14px rgba(24, 28, 39, 0.22), inset 0px 1px 2px rgba(255, 255, 255, 0.16), inset 0px -1px 3px rgba(0, 0, 0, 0.24)',
  },
  translucentButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.30)',
    borderTopColor: 'rgba(255, 255, 255, 0.48)',
    backgroundImage:
      'linear-gradient(to bottom, rgba(255, 255, 255, 0.25) 0%, rgba(255, 255, 255, 0.10) 52%, rgba(255, 255, 255, 0.19) 100%)',
    boxShadow:
      '0px 3px 7px rgba(0, 0, 0, 0.22), inset 0px 1px 3px rgba(0, 0, 0, 0.12), inset 0px -1px 2px rgba(255, 255, 255, 0.30)',
  },
  translucentDarkButton: {
    backgroundColor: 'rgba(24, 28, 39, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderTopColor: 'rgba(255, 255, 255, 0.40)',
    backgroundImage:
      'linear-gradient(to bottom, rgba(255, 255, 255, 0.25) 0%, rgba(255, 255, 255, 0.10) 52%, rgba(255, 255, 255, 0.19) 100%)',
    boxShadow:
      '0px 3px 7px rgba(0, 0, 0, 0.22), inset 0px 1px 3px rgba(0, 0, 0, 0.12), inset 0px -1px 2px rgba(255, 255, 255, 0.24)',
  },
  translucentSelectedButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.48)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.48)',
    borderTopColor: 'rgba(255, 255, 255, 0.64)',
    backgroundImage:
      'linear-gradient(to bottom, rgba(255, 255, 255, 0.25) 0%, rgba(255, 255, 255, 0.10) 52%, rgba(255, 255, 255, 0.19) 100%)',
    boxShadow:
      '0px 3px 7px rgba(0, 0, 0, 0.18), inset 0px 1px 3px rgba(0, 0, 0, 0.14), inset 0px -1px 2px rgba(255, 255, 255, 0.30)',
  },
})

export const FilterStyles = StyleSheet.create({
  button: {
    ...GlossyStyles.translucentButton,
    backgroundColor: 'rgba(255, 255, 255, 0.60)',
  },
})

function createAppAccent(
  rgb: string,
  highlight: string,
  color: string,
  glassTint: string,
  favoriteColor?: string,
) {
  const button = {
    ...GlossyStyles.translucentButton,
    backgroundColor: `${glassTint}b0`,
    borderColor: `rgba(${highlight}, 0.58)`,
    borderTopColor: 'rgba(255, 255, 255, 0.86)',
    borderBottomColor: `rgba(${highlight}, 0.78)`,
    backgroundImage: `linear-gradient(to bottom, rgba(255, 255, 255, 0.66) 0%, rgba(${highlight}, 0.43) 8%, rgba(${highlight}, 0.12) 19%, transparent 30%, transparent 72%, rgba(${rgb}, 0.22) 89%, rgba(${highlight}, 0.52) 100%)`,
    boxShadow: `0px 2px 5px rgba(${rgb}, 0.23), inset 0px 1px 1px rgba(255, 255, 255, 0.78), inset 0px -1px 2px rgba(${highlight}, 0.70), inset 0px 0px 4px rgba(${highlight}, 0.40)`,
  }
  return {
    color,
    glassTint,
    favoriteColor,
    styles: StyleSheet.create({
      button,
      selectedFilter: {
        ...button,
        backgroundColor: `${glassTint}b8`,
      },
      dockSelection: {
        ...button,
        backgroundColor: `${glassTint}ad`,
      },
    }),
  }
}

const grayAccent = createAppAccent('101, 115, 143', '184, 203, 230', '#3a4251', '#536077')
const iconAccents: Record<ColoredAppIcon, ReturnType<typeof createAppAccent>> = {
  Blue: createAppAccent('43, 115, 216', '94, 189, 255', '#2a476f', '#2465b7', '#6ba1e8'),
  Lavender: createAppAccent('134, 91, 215', '193, 158, 255', '#523975', '#764caf', '#ae8be6'),
  Pink: createAppAccent('196, 73, 143', '255, 154, 211', '#743653', '#af4479', '#dc81b3'),
}

export function appAccentForIcon(name: string | null) {
  const baseName = baseAppIconName(name)
  return Object.hasOwn(iconAccents, baseName) ? iconAccents[baseName as ColoredAppIcon] : grayAccent
}

export function useAppAccent() {
  return useAppIcon(({ name }) => appAccentForIcon(name))
}
