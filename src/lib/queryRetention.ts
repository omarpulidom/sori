import type { QueryClient } from '@tanstack/react-query'

const families = {
  search: [
    'search',
    'search-pages-v4',
  ],
  video: [
    'music-video-pages',
    'verified-video-only-v2',
  ],
  detail: [
    'detail-v8',
    'album-header',
    'album-metadata',
    'artist-song-pages',
    'artist-releases',
  ],
}

export function configureRetention(client: QueryClient) {
  for (const [group, names] of Object.entries(families)) {
    const minutes = group === 'search' ? 10 : group === 'video' ? 15 : 45
    for (const name of names)
      client.setQueryDefaults(
        [
          'catalog',
          'youtube-music',
          name,
        ],
        {
          gcTime: minutes * 60000,
        },
      )
  }
}

export function cacheCounts(client: QueryClient) {
  const queries = client.getQueryCache().getAll()
  const counts = {
    count: queries.length,
    inactive: 0,
    search: 0,
    video: 0,
    detail: 0,
    catalog: 0,
    lyrics: 0,
    menus: 0,
  }
  for (const q of queries) {
    if (!q.getObserversCount()) counts.inactive++
    const [root, , family] = q.queryKey
    if (root === 'lyrics') counts.lyrics++
    if (root === 'song-release-appearances') counts.menus++
    if (root !== 'catalog') continue
    counts.catalog++
    if (typeof family !== 'string') continue
    if (families.search.includes(family)) counts.search++
    if (families.video.includes(family)) counts.video++
    if (families.detail.includes(family)) counts.detail++
  }
  return counts
}
