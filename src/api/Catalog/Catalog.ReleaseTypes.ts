import type { CatalogItem } from './Catalog.Schemas'

export function readReleaseType(text?: string): CatalogItem['releaseType'] {
  // The provider puts the release type in its own metadata segment.
  for (const segment of text?.split(/[•·]/) ?? []) {
    switch (segment.trim().toLowerCase()) {
      case 'album':
      case 'álbum':
        return 'album'
      case 'single':
      case 'sencillo':
        return 'single'
      case 'ep':
        return 'ep'
    }
  }
}

export function resolveReleaseType(
  header: string | undefined,
  candidate: CatalogItem['releaseType'],
  trackCount: number,
): CatalogItem['releaseType'] {
  return (
    readReleaseType(header) ??
    candidate ??
    (trackCount === 1 ? 'single' : trackCount > 1 ? 'album' : undefined)
  )
}
