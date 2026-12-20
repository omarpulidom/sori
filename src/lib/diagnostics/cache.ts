import { Image } from 'expo-image'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { cacheArtwork, getCachedArtwork, isRemoteArtwork } from '@/lib/artworkCache'
import { ARTWORK_MAX_PIXELS } from '@/lib/artworkUrl'
import { getMusicRepository } from '@/lib/musicDb/database'
import { queryClient } from '@/lib/qc'

export async function verifyArtworkCache(report: (line: string) => void) {
  const query = 'Kevin MacLeod Monkeys Spinning Monkeys'
  let requests = 0
  const options = {
    queryKey: CatalogHooks.KEYS.search(query, 'song'),
    queryFn: ({ signal }: { signal: AbortSignal }) => {
      requests++
      return CatalogService.search(query, 'song', signal)
    },
  }
  const songs = await queryClient.fetchQuery(options)
  await queryClient.fetchQuery(options)
  if (requests > 1) throw new Error('Consulta repetida')
  report('Caché · búsqueda reutilizada')
  const artworkUri = songs.find((item) => item.artworkUri)?.artworkUri
  if (!artworkUri) throw new Error('La búsqueda no devolvió portadas')
  const path = await cacheArtwork(artworkUri)
  if (!path || (await cacheArtwork(artworkUri)) !== path || getCachedArtwork(artworkUri) !== path)
    throw new Error('La portada no se reutilizó')
  const image = await Image.loadAsync(path)
  if (Math.max(image.width, image.height) * image.scale > ARTWORK_MAX_PIXELS)
    throw new Error('Portada temporal excede resolución')
  report(`Caché · portada local de ${image.width * image.scale} × ${image.height * image.scale} px`)
  image.release()
  const libraryUri = getMusicRepository().readLibraryArtworkUris().find(isRemoteArtwork)
  if (libraryUri) {
    const libraryPath = await cacheArtwork(libraryUri)
    if (!libraryPath?.includes('/sori-library-artwork/'))
      throw new Error('Portada de biblioteca sin persistir')
    const persisted = await Image.loadAsync(libraryPath)
    if (Math.max(persisted.width, persisted.height) * persisted.scale > ARTWORK_MAX_PIXELS)
      throw new Error('Portada persistente excede resolución')
    report(
      `Caché · portada de biblioteca ${persisted.width * persisted.scale} × ${persisted.height * persisted.scale} px`,
    )
    persisted.release()
  }
}
