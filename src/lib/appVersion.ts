import Constants from 'expo-constants'
import { Platform } from 'react-native'

export const appVersion = Constants.expoConfig?.version
export const buildVersion =
  Platform.OS === 'ios'
    ? Constants.platform?.ios?.buildNumber
    : (
        Constants.platform?.android?.versionCode ?? Constants.expoConfig?.android?.versionCode
      )?.toString()
