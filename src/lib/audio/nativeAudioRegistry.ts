import { requireOptionalNativeModule } from 'expo'
import { Directory, File, Paths } from 'expo-file-system'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'

export type RegisteredAudioFile = {
  file: File
  durationMs: number
  providerId: string
  recentAlbum?: CatalogItem
  registrySourceId?: string
  retain?: () => (() => void) | undefined
  release?: () => void
}

export type NativeFile = {
  sourceId: string
  fileUri: string
  providerId: string
  durationMs: number
  byteSize: number
}

type Interval = {
  firstSegment: number
  lastSegment: number
  startMs: number
  endMs: number
}

export type AudioSupplySnapshot = {
  sessionId: string
  sourceId?: string
  providerId?: string
  format?: {
    providerId: string
    itag: number
    version: string
    xtags?: string
  }
  durationMs: number
  startMs: number
  bufferedUntilMs: number
  publishedUntilMs: number
  resumeAtMs: number
  manifestId?: string
  uri?: string
  generation: number
  complete: boolean
  rangeComplete: boolean
  downloadedBytes: number
  downloaded: Interval[]
  published?: Interval
  completeFile?: NativeFile
}

export type AudioSegmentInfo = {
  number: number
  startMs: number
  endMs: number
  durationMs: number
}

export type NativeSabrSnapshot = {
  jobId: string
  state: 'running' | 'waitingResume' | 'bufferReady' | 'completed' | 'failed' | 'cancelled'
  supply?: AudioSupplySnapshot
  file?: NativeFile
  errorCategory?: string
  errorCode?: number
  renewDescriptor: boolean
  referenceFallback: boolean
  requests: number
  receivedBytes: number
}

type NativeSabrMode = 'full' | 'initialBuffer' | 'waitAfterBuffer'

type NativeRegistry = {
  supportsSabrBufferReadyEvent?(): boolean
  supportsResumeFileSavedEvent?(): boolean
  syncDownloadActivity?(state: string | null): Promise<void>
  downloadNetworkConnected?(): boolean | null
  addListener?(
    event: 'onStopRestoredDownload',
    listener: () => void,
  ): {
    remove(): void
  }
  addListener?(
    event: 'onDownloadNetworkChanged',
    listener: (payload: { connected: boolean }) => void,
  ): {
    remove(): void
  }
  addListener?(
    event: 'onSabrBufferReady',
    listener: (payload: { jobId: string }) => void,
  ): {
    remove(): void
  }
  addListener?(
    event: 'onResumeFileSaved',
    listener: (payload: { bytes: number }) => void,
  ): {
    remove(): void
  }
  planDownload?(pending: string[], deferred: string[], blocked: boolean): Promise<string | null>
  persistDownload?(
    trackId: string,
    sourceId: string,
    fileName: string,
  ): Promise<{
    byteSize: number
    checksum: string
    durationMs: number
  }>
  configureAudioRegistry(root: string): void
  lookupAudioFile(trackId: string): string | null
  invalidateAudioFile(trackId: string, uri: string): void
  invalidateAudioTrack?(trackId: string): void
  retainAudioFile(uri: string, token: string): boolean
  releaseAudioFile(token: string): void
  openAudioSupply(
    root: string,
    trackId: string,
    positionMs: number,
    publish: boolean,
  ): Promise<string>
  bindAudioSupply(
    sessionId: string,
    formatJSON: string,
    durationMs: number,
    targetDuration: number,
  ): Promise<string>
  allocateAudioStage(sessionId: string): Promise<string>
  discardAudioStage(sessionId: string, uri: string): Promise<void>
  commitAudioInitialization(sessionId: string, uri: string, bytes: number): Promise<string>
  commitAudioSegment(
    sessionId: string,
    uri: string,
    bytes: number,
    infoJSON: string,
    endTimeMs: number,
    endSegment: number | null,
  ): Promise<string>
  finishAudioSupply(
    sessionId: string,
    endTimeMs: number,
    endSegment: number | null,
  ): Promise<string>
  assembleAudioSupply(sessionId: string): Promise<string | null>
  audioSupplySnapshot(sessionId: string): Promise<string>
  verifyAudioSupply(sessionId: string): Promise<boolean>
  closeAudioConsumer(sessionId: string): void
  closeAudioTransfer(sessionId: string): Promise<void>
  startSabrTransfer?(
    sessionId: string,
    descriptorJSON: string,
    mode: NativeSabrMode,
  ): Promise<string>
  sabrTransferSnapshot?(jobId: string): Promise<string | null>
  resumeSabrTransfer?(jobId: string): void
  releaseSabrTransfer?(jobId: string): Promise<void>
}

const candidate = requireOptionalNativeModule<NativeRegistry>('SoriStreaming')
export const nativeAudioRegistry =
  typeof candidate?.configureAudioRegistry === 'function' ? candidate : undefined
export const nativeSabrAvailable =
  typeof nativeAudioRegistry?.startSabrTransfer === 'function' &&
  typeof nativeAudioRegistry?.sabrTransferSnapshot === 'function' &&
  typeof nativeAudioRegistry?.resumeSabrTransfer === 'function' &&
  typeof nativeAudioRegistry?.releaseSabrTransfer === 'function'
export const audioCacheDirectory = new Directory(Paths.cache, 'sori-playback')
const albums = new Map<string, CatalogItem>()
let sequence = 0
let configured = false

export function requireNativeAudioRegistry() {
  if (!nativeAudioRegistry) throw new Error('El registro nativo de audio no está disponible')
  return nativeAudioRegistry
}

export function configureNativeAudioRegistry() {
  if (!nativeAudioRegistry || configured) return
  nativeAudioRegistry.configureAudioRegistry(audioCacheDirectory.uri)
  configured = true
}

export function rememberSourceAlbum(sourceId: string | undefined, album: CatalogItem | undefined) {
  if (sourceId && album) albums.set(sourceId, album)
}

export function readSourceAlbum(sourceId?: string) {
  return sourceId ? albums.get(sourceId) : undefined
}

export function registeredAudioFile(record: NativeFile): RegisteredAudioFile {
  const file = new File(record.fileUri)
  return {
    file,
    durationMs: record.durationMs,
    providerId: record.providerId,
    recentAlbum: readSourceAlbum(record.sourceId),
    registrySourceId: record.sourceId,
    retain: () => {
      const token = `js-file-${Date.now()}-${++sequence}`
      if (!nativeAudioRegistry?.retainAudioFile(file.uri, token)) return undefined
      let released = false
      return () => {
        if (released) return
        released = true
        nativeAudioRegistry.releaseAudioFile(token)
      }
    },
  }
}

export function getRegisteredAudioFile(trackId: string) {
  if (!nativeAudioRegistry) return undefined
  try {
    configureNativeAudioRegistry()
    const result = nativeAudioRegistry.lookupAudioFile(trackId)
    if (!result) return undefined
    return registeredAudioFile(JSON.parse(result) as NativeFile)
  } catch {
    return undefined
  }
}

export function invalidateRegisteredAudioFile(trackId: string, file: File) {
  nativeAudioRegistry?.invalidateAudioFile(trackId, file.uri)
}

export async function readAudioSupply(sessionId: string): Promise<AudioSupplySnapshot | undefined> {
  if (!nativeAudioRegistry) return undefined
  return JSON.parse(await nativeAudioRegistry.audioSupplySnapshot(sessionId)) as AudioSupplySnapshot
}
