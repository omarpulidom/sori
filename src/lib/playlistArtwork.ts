import { Directory, File, Paths } from 'expo-file-system'
import type { ImageSourcePropType } from 'react-native'

const COVER_PREFIX = 'playlist-cover:'

function coverDirectory() {
  return new Directory(Paths.document, 'playlist-covers')
}

function localCover(artworkUri?: string) {
  const name = artworkUri?.startsWith(COVER_PREFIX) ? artworkUri.slice(COVER_PREFIX.length) : ''
  return /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(name) ? new File(coverDirectory(), name) : undefined
}

export function playlistArtwork(artworkUri?: string): ImageSourcePropType | undefined {
  if (!artworkUri) return undefined
  const file = localCover(artworkUri)
  return artworkUri.startsWith(COVER_PREFIX)
    ? file?.exists
      ? {
          uri: file.uri,
        }
      : undefined
    : {
        uri: artworkUri,
      }
}

export async function savePlaylistArtwork(uri: string) {
  const directory = coverDirectory()
  directory.create({
    idempotent: true,
    intermediates: true,
  })
  const source = new File(uri)
  const extension = source.extension.match(/^\.[a-zA-Z0-9]+$/)?.[0] ?? '.jpg'
  const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${extension}`
  const destination = new File(directory, name)
  try {
    await source.copy(destination)
    return COVER_PREFIX + name
  } catch (error) {
    if (destination.exists) destination.delete()
    throw error
  }
}

export function removePlaylistArtwork(artworkUri?: string) {
  const file = localCover(artworkUri)
  if (file?.exists) file.delete()
}

export async function pickPlaylistArtwork() {
  const { launchImageLibraryAsync } = await import('expo-image-picker')
  const result = await launchImageLibraryAsync({
    mediaTypes: [
      'images',
    ],
    allowsEditing: true,
    aspect: [
      1,
      1,
    ],
    quality: 0.85,
  })
  return result.canceled ? undefined : result.assets[0]?.uri
}
