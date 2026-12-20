import Innertube, {
  GridContinuation,
  MusicPlaylistShelfContinuation,
  MusicShelfContinuation,
  Parser,
  YTNodes,
} from 'youtubei.js/react-native'
import { registerCatalogParsers } from './Catalog.Parser'
import {
  type CatalogArtistReleaseSources,
  type CatalogBrowseReference,
  CatalogBrowseReferenceSchema,
  type CatalogDetail,
  CatalogDetailSchema,
  type CatalogItem,
  CatalogItemSchema,
  type CatalogKind,
  type CatalogPage,
  CatalogPageSchema,
  type CatalogSearchKind,
  CatalogSuggestionsResponseSchema,
} from './Catalog.Schemas'

let session: Promise<Innertube> | undefined

const catalogFetch: typeof fetch = async (input, init) => {
  const controller = new AbortController()
  const upstream = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  const abort = () => controller.abort()
  if (upstream?.aborted) abort()
  upstream?.addEventListener('abort', abort, {
    once: true,
  })
  const timeout = setTimeout(abort, 15000)
  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timeout)
    upstream?.removeEventListener('abort', abort)
  }
}

function createSession() {
  registerCatalogParsers()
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
  const subtitle = node.subtitle.toString()
  const artists = node.subtitle.runs?.flatMap((run) => {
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
  const result = CatalogItemSchema.safeParse({
    provider: 'youtube-music',
    kind,
    id: endpoint.browseId ?? endpoint.videoId,
    title: node.title.toString(),
    subtitle: textMetadata(subtitle) || (kind === 'artist' ? 'Artista' : undefined),
    year: Number(subtitle.match(/\b(?:19|20)\d{2}\b/)?.[0]) || undefined,
    releaseType:
      kind === 'album'
        ? /^(single|sencillo)\b/i.test(subtitle)
          ? 'single'
          : /^ep\b/i.test(subtitle)
            ? 'ep'
            : undefined
        : undefined,
    artists,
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
        (kind === 'album' ? textMetadata(node.flex_columns.at(1)?.title.toString()) : undefined) ||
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

function continuationToken(nodes: readonly unknown[], fallback?: string | null) {
  const item = nodes.find(
    (node): node is YTNodes.ContinuationItem => node instanceof YTNodes.ContinuationItem,
  )
  const token = item?.endpoint.payload.token
  return fallback || (typeof token === 'string' ? token : undefined)
}

function artistMetadata(entry: CatalogItem, artist: CatalogItem): CatalogItem {
  return {
    ...entry,
    subtitle: entry.subtitle || artist.title,
    artists: entry.artists?.length
      ? entry.artists
      : [
          {
            id: artist.id,
            title: artist.title,
          },
        ],
  }
}

function browsePage(page: ReturnType<typeof Parser.parseResponse>, kind: 'song' | 'album') {
  const shelf =
    kind === 'song'
      ? page.contents_memo?.getType(YTNodes.MusicPlaylistShelf)?.[0]
      : page.contents_memo?.getType(YTNodes.Grid)?.[0]
  const continuation = page.continuation_contents
  const continued =
    continuation instanceof MusicPlaylistShelfContinuation ||
    continuation instanceof GridContinuation
      ? continuation
      : undefined
  const appendActions = page.on_response_received_actions?.filterType(
    YTNodes.AppendContinuationItemsAction,
  )
  if (!continued && !shelf && !appendActions?.length)
    throw new Error('El proveedor no devolvió la página de la colección')
  const appended = appendActions?.flatMap((action) => action.contents ?? [])
  const nodes = continued?.contents ?? shelf?.contents ?? appended ?? []
  return {
    items: normalizeItems(nodes, kind),
    cursor: continuationToken(nodes, continued?.continuation ?? shelf?.continuation),
  }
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
      if (!response.success) throw new Error('No se pudieron cargar más resultados')
      const page = Parser.parseResponse(response.data)
      const contents = page.continuation_contents
      const shelf = contents instanceof MusicShelfContinuation ? contents : undefined
      const nodes =
        shelf?.contents ??
        page.on_response_received_actions
          ?.filterType(YTNodes.AppendContinuationItemsAction)
          .flatMap((action) => action.contents ?? []) ??
        []
      return CatalogPageSchema.parse({
        items: normalizeItems(nodes, kind === 'all' ? undefined : kind),
        cursor: continuationToken(nodes, shelf?.continuation),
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
          const children = normalizeItems(section.contents ?? []).map((item) => {
            if (card?.kind === 'artist' && (item.kind === 'song' || item.kind === 'album'))
              return artistMetadata(item, card)
            if (card?.kind === 'album' && item.kind === 'song')
              return {
                ...item,
                subtitle: item.subtitle || card.subtitle,
                artists: item.artists?.length ? item.artists : card.artists,
                album: item.album ?? {
                  id: card.id,
                  title: card.title,
                },
              }
            return item
          })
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
      cursor:
        kind === 'all' ? undefined : continuationToken(shelf?.contents ?? [], shelf?.continuation),
    })
  }

  static async suggestions(query: string, signal?: AbortSignal) {
    if (!query.trim()) return []
    signal?.throwIfAborted()
    const catalog = await getSession()
    signal?.throwIfAborted()
    const response = await catalog.session.actions.execute('/music/get_search_suggestions', {
      input: query.trim(),
      client: 'YTMUSIC',
    })
    signal?.throwIfAborted()
    if (!response.success) throw new Error('No se pudieron cargar las sugerencias')
    return CatalogSuggestionsResponseSchema.parse(response.data)
  }

  static async detail(item: CatalogItem, signal?: AbortSignal): Promise<CatalogDetail> {
    signal?.throwIfAborted()
    const catalog = await getSession()
    signal?.throwIfAborted()
    let items: CatalogItem[] = []
    let detail = item
    let releaseSources: CatalogArtistReleaseSources | undefined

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
        releaseSources = {}
        const sources = releaseSources
        items = artist.sections
          .flatMap((section) => {
            if (
              section instanceof YTNodes.MusicShelf &&
              /top songs|canciones más escuchadas|canciones principales|canciones populares/i.test(
                section.title.toString(),
              )
            )
              return normalizeItems(section.contents, 'song')
            if (!(section instanceof YTNodes.MusicCarouselShelf)) return []
            const title = section.header?.title.toString().toLocaleLowerCase() ?? ''
            const group = /^(álbumes|albums)$/.test(title)
              ? 'albums'
              : /single|sencillo|\beps?\b/.test(title)
                ? 'singles'
                : undefined
            if (!group) return []
            const endpoint = section.header?.more_content?.endpoint?.payload
            const ref = CatalogBrowseReferenceSchema.safeParse({
              id: endpoint?.browseId,
              params: endpoint?.params,
            })
            if (ref.success) sources[group] = ref.data
            return normalizeItems(section.contents, 'album').map((release) => ({
              ...release,
              releaseType:
                group === 'singles' ? (release.releaseType ?? ('single' as const)) : undefined,
            }))
          })
          .map((entry) => artistMetadata(entry, detail))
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
        items = normalizeItems(playlist.items ?? [], 'song')
        let page = playlist
        const seenPages = new Set([
          playlist.items
            .map((entry) =>
              entry instanceof YTNodes.ContinuationItem ? entry.endpoint.payload.token : entry.id,
            )
            .join(','),
        ])
        while (page.has_continuation) {
          signal?.throwIfAborted()
          page = await page.getContinuation()
          signal?.throwIfAborted()
          const nextItems = normalizeItems(page.items ?? [], 'song')
          const key = page.items
            .map((entry) =>
              entry instanceof YTNodes.ContinuationItem ? entry.endpoint.payload.token : entry.id,
            )
            .join(',')
          if (seenPages.has(key)) break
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
      releaseSources,
    })
  }

  static async artistSongsPage(
    item: CatalogItem,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<CatalogPage> {
    signal?.throwIfAborted()
    const catalog = await getSession()
    signal?.throwIfAborted()
    if (cursor) {
      const response = await catalog.session.actions.execute('/browse', {
        client: 'YTMUSIC',
        continuation: cursor,
      })
      signal?.throwIfAborted()
      if (!response.success) throw new Error('No se pudieron cargar más canciones')
      const page = browsePage(Parser.parseResponse(response.data), 'song')
      return CatalogPageSchema.parse({
        ...page,
        items: page.items.map((song) => artistMetadata(song, item)),
      })
    }
    const artist = await catalog.music.getArtist(item.id)
    signal?.throwIfAborted()
    const shelf = artist.sections.find(
      (section): section is YTNodes.MusicShelf =>
        section instanceof YTNodes.MusicShelf &&
        /top songs|canciones más escuchadas|canciones principales|canciones populares/i.test(
          section.title.toString(),
        ),
    )
    if (!shelf)
      return {
        items: [],
      }
    if (!shelf.endpoint)
      return {
        items: normalizeItems(shelf.contents, 'song').map((song) => artistMetadata(song, item)),
      }
    const response = await shelf.endpoint.call(catalog.session.actions, {
      client: 'YTMUSIC',
      parse: true,
    })
    signal?.throwIfAborted()
    const page = browsePage(response, 'song')
    return CatalogPageSchema.parse({
      ...page,
      items: page.items.map((song) => artistMetadata(song, item)),
    })
  }

  static async artistReleasePage(
    artist: CatalogItem,
    source: CatalogBrowseReference,
    group: 'albums' | 'singles',
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<CatalogPage> {
    signal?.throwIfAborted()
    const catalog = await getSession()
    signal?.throwIfAborted()
    const response = await catalog.session.actions.execute(
      '/browse',
      cursor
        ? {
            client: 'YTMUSIC',
            continuation: cursor,
          }
        : {
            client: 'YTMUSIC',
            browseId: source.id,
            params: source.params,
          },
    )
    signal?.throwIfAborted()
    if (!response.success) throw new Error('No se pudieron cargar los lanzamientos')
    const page = browsePage(Parser.parseResponse(response.data), 'album')
    return CatalogPageSchema.parse({
      ...page,
      items: page.items.map((entry) =>
        artistMetadata(
          {
            ...entry,
            releaseType: group === 'singles' ? (entry.releaseType ?? 'single') : undefined,
          },
          artist,
        ),
      ),
    })
  }
}
