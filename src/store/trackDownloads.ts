import { Directory, File, Paths } from 'expo-file-system'
import { create } from 'zustand'

function readDownloadedTrackIds(): ReadonlySet<string> {
  const directory = new Directory(Paths.document, 'track-downloads')
  if (!directory.exists) return new Set()

  return new Set(
    directory.list().flatMap((entry) =>
      entry instanceof Directory &&
      entry
        .list()
        .some(
          (file) =>
            file instanceof File &&
            /\.(m4a|mp3|aac|opus|ogg|flac|wav|webm|mp4)$/i.test(file.name) &&
            file.size > 0,
        )
        ? [
            entry.name,
          ]
        : [],
    ),
  )
}

export const useTrackDownloads = create<{
  trackIds: ReadonlySet<string>
  refresh: () => void
}>((set) => ({
  trackIds: readDownloadedTrackIds(),
  refresh: () =>
    set({
      trackIds: readDownloadedTrackIds(),
    }),
}))
