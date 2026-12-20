import Innertube, {
  MusicShelfContinuation,
  Parser,
  YTNodes,
} from 'youtubei.js/react-native'
import {
  type CatalogDetail,
  CatalogDetailSchema,
  type CatalogItem,
  CatalogItemSchema,
  type CatalogKind,
  type CatalogPage,
  CatalogPageSchema,
  type CatalogSearchKind,
} from './Catalog.Schemas'

let session: Promise<Innertube> | undefined

const catalogFetch: typeof fetch = async (input, init) => {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timeout)
  }
}

function createSession() {
  return Innertube.create({
    lang: 'es',
    location: 'MX',
    device_category: 'mobile',
    retrieve_player: false,
    enable_session_cache: false,
    fail_fast: true,
    fetch: catalogFetch,
  })
}

function getSession() {
  session ??= createSession().catch((error: unknown) => {
    session = undefined
    throw error
  })
  return session
}

function bestArtwork(
  thumbnails: readonly {
    url: string
    width: number
    height: number
  }[],
) {
  return thumbnails.reduce<(typeof thumbnails)[number] | undefined>(
    (best, item) => (!best || item.width * item.height > best.width * best.height ? item : best),
    undefined,
  )?.url
}

function headerArtwork(header: unknown) {
  if (header instanceof YTNodes.MusicDetailHeader) return bestArtwork(header.thumbnails)
  if (header instanceof YTNodes.MusicVisualHeader) return bestArtwork(header.thumbnail)
  if (
    header instanceof YTNodes.MusicResponsiveHeader ||
    header instanceof YTNodes.MusicImmersiveHeader
  )
    return bestArtwork(header.thumbnail?.contents ?? [])
}

function textMetadata(text?: string) {
  return text
    ?.split(/\s*[•·]\s*/)
    .filter(
      (part) =>
        part &&
        !/^(?:canción|song|álbum|album|single|sencillo|ep|artista|artist|lista(?: de reproducción)?|playlist|\d+(?::\d+)+|\d{4})$/i.test(
          part,
        ),
    )
    .join(' · ')
}

function cardItem(node: YTNodes.MusicCardShelf): CatalogItem | undefined {
  const endpoint = node.on_tap.payload
  const pageType =
    endpoint.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType
  const kind =
    pageType === 'MUSIC_PAGE_TYPE_ARTIST'
      ? 'artist'
      : pageType === 'MUSIC_PAGE_TYPE_ALBUM'
        ? 'album'
        : pageType === 'MUSIC_PAGE_TYPE_PLAYLIST'
          ? 'playlist'
          : /^(canción|song)\b/i.test(node.subtitle.toString())
            ? 'song'
            : undefined
  const result = CatalogItemSchema.safeParse({
    provider: 'youtube-music',
    kind,
    id: endpoint.browseId ?? endpoint.videoId,
    title: node.title.toString(),
    subtitle: textMetadata(node.subtitle.toString()) || (kind === 'artist' ? 'Artista' : undefined),
    artworkUri: bestArtwork(node.thumbnail?.contents ?? []),
  })
  return result.success ? result.data : undefined
}

function normalize(node: unknown, album?: CatalogItem): CatalogItem | undefined {
  if (node instanceof YTNodes.MusicResponsiveListItem) {
    if (
      node.endpoint?.payload?.browseEndpointContextSupportedConfigs
        ?.browseEndpointContextMusicConfig?.pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL'
    )
      return undefined
    // Album shelves can label their musical tracks as video internally.
    const kind = album && node.item_type === 'video' ? 'song' : node.item_type
    const result = CatalogItemSchema.safeParse({
      provider: 'youtube-music',
      kind,
      id: node.id,
      title: node.title ?? node.name,
      subtitle:
        node.artists?.map((artist) => artist.name).join(', ') ||
        node.authors?.map((artist) => artist.name).join(', ') ||
        node.author?.name ||
        album?.subtitle ||
        textMetadata(node.flex_columns.at(1)?.title.toString()) ||
        (kind === 'artist' ? 'Artista' : undefined),
      year: Number(node.year) || undefined,
      artworkUri: bestArtwork(node.thumbnails) ?? album?.artworkUri,
      durationMs: node.duration && Math.round(node.duration.seconds * 1000),
      artists: (
        node.artists ??
        node.authors ??
        (node.author
          ? [
              node.author,
            ]
          : undefined)
      )?.flatMap((artist) =>
        artist.channel_id && artist.name
          ? [
              {
                id: artist.channel_id,
                title: artist.name,
              },
            ]
          : [],
      ),
      album:
        node.album?.id && node.album.name
          ? {
              id: node.album.id,
              title: node.album.name,
            }
          : album
            ? {
                id: album.id,
                title: album.title,
              }
            : undefined,
    })
    return result.success ? result.data : undefined
  }

  if (node instanceof YTNodes.MusicTwoRowItem) {
    const result = CatalogItemSchema.safeParse({
      provider: 'youtube-music',
      kind: node.item_type,
      id: node.id,
      title: node.title.toString(),
      subtitle:
        node.artists?.map((artist) => artist.name).join(', ') ||
        node.author?.name ||
        textMetadata(node.subtitle.toString()),
      year: Number(node.year) || undefined,
      releaseType: /(^|[•·]\s*)ep(?:\s*[•·]|$)/i.test(node.subtitle.toString())
        ? 'ep'
        : /single|sencillo/i.test(node.subtitle.toString())
          ? 'single'
          : undefined,
      artworkUri: bestArtwork(node.thumbnail),
      artists: node.artists?.flatMap((artist) =>
        artist.channel_id && artist.name
          ? [
              {
                id: artist.channel_id,
                title: artist.name,
              },
            ]
          : [],
      ),
    })
    return result.success ? result.data : undefined
  }
}

function normalizeItems(nodes: readonly unknown[], kind?: CatalogKind, album?: CatalogItem) {
  const items: CatalogItem[] = []
  for (const node of nodes) {
    const item = normalize(node, album)
    if (item && (!kind || item.kind === kind)) items.push(item)
  }
  return items
}

export class CatalogService {
  static async search(query: string, kind: CatalogKind, signal?: AbortSignal) {
    return (await CatalogService.searchPage(query, kind, undefined, signal)).items
  }

  static async searchPage(
    query: string,
    kind: CatalogSearchKind,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<CatalogPage> {
    const term = query.trim()
    if (!term)
      return {
        items: [],
      }
    signal?.throwIfAborted()
    const catalog = await getSession()
    signal?.throwIfAborted()
    if (cursor) {
      const response = await catalog.session.actions.execute('/search', {
        continuation: cursor,
        client: 'YTMUSIC',
      })
      signal?.throwIfAborted()
      const contents = Parser.parseResponse(response.data).continuation_contents?.as(
        MusicShelfContinuation,
      )
      return CatalogPageSchema.parse({
        items: normalizeItems(contents?.contents ?? [], kind === 'all' ? undefined : kind),
        cursor: contents?.continuation,
      })
    }
    const response = await catalog.music.search(term, {
      type: kind,
    })
    signal?.throwIfAborted()
    const items =
      response.contents?.flatMap((section) => {
        if (section instanceof YTNodes.MusicCardShelf) {
          const card = cardItem(section)
          const children = normalizeItems(section.contents ?? []).map((item) =>
            card?.kind === 'artist' && item.kind === 'song' && !item.subtitle
              ? {
                  ...item,
                  subtitle: card.title,
                  artists: [
                    {
                      id: card.id,
                      title: card.title,
                    },
                  ],
                }
              : item,
          )
          return card
            ? [
                card,
                ...children,
              ]
            : children
        }
        if (section instanceof YTNodes.MusicShelf || section instanceof YTNodes.ItemSection)
          return normalizeItems(section.contents ?? [])
        return []
      }) ?? []
    const shelf = response.contents?.find(
      (section): section is YTNodes.MusicShelf => section instanceof YTNodes.MusicShelf,
    )
    return CatalogPageSchema.parse({
      items: kind === 'all' ? items : items.filter((item) => item.kind === kind),
      cursor: kind === 'all' ? undefined : shelf?.continuation,
    })
  }

  static async suggestions(query: string, signal?: AbortSignal) {
    if (!query.trim()) return []
    signal?.throwIfAborted()
    const catalog = await getSession()
    const sections = await catalog.music.getSearchSuggestions(query.trim())
    signal?.throwIfAborted()
    return [
      ...new Set(
        sections.flatMap((section) =>
          section.contents.flatMap((item) =>
            item instanceof YTNodes.SearchSuggestion
              ? [
                  item.suggestion.toString(),
                ]
              : [],
          ),
        ),
      ),
    ]
      .filter(Boolean)
      .slice(0, 8)
  }

  static async detail(item: CatalogItem, signal?: AbortSignal): Promise<CatalogDetail> {
    signal?.throwIfAborted()
    const catalog = await getSession()
    signal?.throwIfAborted()
    let items: CatalogItem[] = []
    let detail = item

    switch (item.kind) {
      case 'song': {
        const track = await catalog.music.getInfo(item.id)
        const { basic_info: info } = track
        detail = {
          ...item,
          title: info.title ?? item.title,
          durationMs:
            info.duration === undefined ? item.durationMs : Math.round(info.duration * 1000),
        }
        break
      }
      case 'album': {
        const album = await catalog.music.getAlbum(item.id)
        const header = album.header
        const credits =
          header instanceof YTNodes.MusicResponsiveHeader
            ? header.strapline_text_one?.runs?.flatMap((run) => {
                const id = 'endpoint' in run ? run.endpoint?.payload?.browseId : undefined
                return typeof id === 'string' && id.startsWith('UC')
                  ? [
                      {
                        id,
                        title: run.text,
                      },
                    ]
                  : []
              })
            : header instanceof YTNodes.MusicDetailHeader && header.author?.channel_id
              ? [
                  {
                    id: header.author.channel_id,
                    title: header.author.name,
                  },
                ]
              : undefined
        detail = {
          ...item,
          subtitle: credits?.length
            ? credits.map((credit) => credit.title).join(', ')
            : item.subtitle,
          artists: credits?.length ? credits : item.artists,
          title: album.header?.title.toString() || item.title,
          artworkUri: headerArtwork(album.header) ?? item.artworkUri,
          year:
            Number(
              (album.header instanceof YTNodes.MusicDetailHeader
                ? album.header.year
                : album.header?.subtitle.toString()
              )?.match(/\b(?:19|20)\d{2}\b/)?.[0],
            ) || item.year,
        }
        items = normalizeItems(album.contents, 'song', detail)
        break
      }
      case 'artist': {
        const artist = await catalog.music.getArtist(item.id)
        detail = {
          ...item,
          title: artist.header?.title?.toString() || item.title,
          artworkUri: headerArtwork(artist.header) ?? item.artworkUri,
        }
        items = artist.sections.flatMap((section) => {
          if (section instanceof YTNodes.MusicShelf) {
            const title = section.title.toString().toLocaleLowerCase()
            if (
              /top songs|canciones más escuchadas|canciones principales|canciones populares/.test(
                title,
              )
            )
              return normalizeItems(section.contents, 'song').map((song) => ({
                ...song,
                subtitle: song.subtitle || detail.title,
                artists: song.artists?.length
                  ? song.artists
                  : [
                      {
                        id: detail.id,
                        title: detail.title,
                      },
                    ],
              }))
          }
          if (section instanceof YTNodes.MusicCarouselShelf) {
            const title = section.header?.title.toString().toLocaleLowerCase() ?? ''
            if (/^(álbumes|albums)$/.test(title)) return normalizeItems(section.contents, 'album')
            if (/single|sencillo|\beps?\b/.test(title))
              return normalizeItems(section.contents, 'album').map((release) => ({
                ...release,
                releaseType: release.releaseType ?? ('single' as const),
              }))
          }
          return []
        })
        items = items.map((entry) => ({
          ...entry,
          subtitle: entry.subtitle || detail.title,
          artists: entry.artists?.length
            ? entry.artists
            : [
                {
                  id: detail.id,
                  title: detail.title,
                },
              ],
        }))
        break
      }
      case 'playlist': {
        const playlist = await catalog.music.getPlaylist(item.id)
        const title =
          playlist.header && 'title' in playlist.header
            ? playlist.header.title.toString()
            : undefined
        detail = {
          ...item,
          title: title || item.title,
          artworkUri: headerArtwork(playlist.header) ?? item.artworkUri,
        }
        items = normalizeItems(playlist.items ?? [])
        let page = playlist
        const seenPages = new Set([
          items.map((entry) => entry.id).join(','),
        ])
        while (page.has_continuation) {
          signal?.throwIfAborted()
          page = await page.getContinuation()
          const nextItems = normalizeItems(page.items ?? [])
          const key = nextItems.map((entry) => entry.id).join(',')
          if (!nextItems.length || seenPages.has(key)) break
          seenPages.add(key)
          items.push(...nextItems)
        }
        break
      }
    }

    signal?.throwIfAborted()
    return CatalogDetailSchema.parse({
      item: detail,
      items,
    })
  }

  static async artistSongs(item: CatalogItem, signal?: AbortSignal): Promise<CatalogItem[]> {
    signal?.throwIfAborted()
    const catalog = await getSession()
    const artist = await catalog.music.getArtist(item.id)
    const shelf = artist.sections.find(
      (section): section is YTNodes.MusicShelf =>
        section instanceof YTNodes.MusicShelf &&
        /top songs|canciones más escuchadas|canciones principales|canciones populares/i.test(
          section.title.toString(),
        ),
    )
    signal?.throwIfAborted()
    if (!shelf) return []
    if (!shelf.endpoint) return normalizeItems(shelf.contents, 'song')
    const page = await shelf.endpoint.call(catalog.session.actions, {
      client: 'YTMUSIC',
      parse: true,
    })
    signal?.throwIfAborted()
    return normalizeItems(
      page.contents_memo?.getType(YTNodes.MusicPlaylistShelf)?.[0]?.contents ?? shelf.contents,
      'song',
    ).map((song) => ({
      ...song,
      subtitle: song.subtitle || item.title,
      artists: song.artists?.length
        ? song.artists
        : [
            {
              id: item.id,
              title: item.title,
            },
          ],
    }))
  }
}
