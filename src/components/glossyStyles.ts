import { StyleSheet } from 'react-native'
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
  darkButton: {
    backgroundColor: Colors.primary,
    borderWidth: 1,
    borderColor: '#343c4a',
    borderTopColor: '#616c7c',
    backgroundImage: 'linear-gradient(to bottom, #454e5c 0%, #2c3442 42%, #181c27 100%)',
    boxShadow:
      '0px 2px 5px rgba(24, 28, 39, 0.22), inset 0px 1px 2px rgba(255, 255, 255, 0.20), inset 0px -1px 2px rgba(0, 0, 0, 0.32)',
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
    backgroundColor: 'rgba(24, 28, 39, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderTopColor: 'rgba(255, 255, 255, 0.40)',
    backgroundImage:
      'linear-gradient(to bottom, rgba(255, 255, 255, 0.25) 0%, rgba(255, 255, 255, 0.10) 52%, rgba(255, 255, 255, 0.19) 100%)',
    boxShadow:
      '0px 3px 7px rgba(0, 0, 0, 0.22), inset 0px 1px 3px rgba(0, 0, 0, 0.12), inset 0px -1px 2px rgba(255, 255, 255, 0.24)',
  },
  translucentSelectedButton: {
    backgroundColor: 'rgba(104, 113, 129, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.40)',
    borderTopColor: 'rgba(104, 113, 129, 0.24)',
    backgroundImage:
      'linear-gradient(to bottom, rgba(104, 113, 129, 0.14) 0%, rgba(255, 255, 255, 0.10) 52%, rgba(255, 255, 255, 0.19) 100%)',
    boxShadow:
      '0px 3px 7px rgba(0, 0, 0, 0.18), inset 0px 1px 3px rgba(0, 0, 0, 0.14), inset 0px -1px 2px rgba(255, 255, 255, 0.30)',
  },
})
