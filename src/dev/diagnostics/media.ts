import { fetch } from 'expo/fetch'
import { type AudioPlayer, type AudioSource, setAudioModeAsync } from 'expo-audio'
import { Directory, File, FileMode, Paths } from 'expo-file-system'
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite'
import type { CatalogAudioSource } from '@/api/Catalog/Catalog.Schemas'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { normalizeSabrMp4Duration } from '@/lib/audio/mp4'

// CC0 recording by triangelx. See IMPLEMENTATION_PLAN.md for provenance.
export const SAMPLE_AUDIO = {
  title: 'Emotional piano',
  artist: 'triangelx',
  uri: 'https://upload.wikimedia.org/wikipedia/commons/7/70/Emotional_piano.wav',
  bytes: 2822444,
  sha1: 'e8c449fba4fe1eb5e67e0923b6b696f2105584c5',
} as const

const databaseName = 'sori-diagnostics.db'
const sampleName = 'emotional-piano.wav'
let databaseQueue: Promise<unknown> = Promise.resolve()

function audioDirectory() {
  const directory = new Directory(Paths.document, 'diagnostics')
  directory.create({
    idempotent: true,
    intermediates: true,
  })
  return directory
}

function withProbeDatabase<T>(action: (database: SQLiteDatabase) => Promise<T>): Promise<T> {
  const result = databaseQueue.then(async () => {
    const database = await openDatabaseAsync(databaseName, {
      useNewConnection: true,
    })
    try {
      await database.execAsync(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS probe_runs (
        id INTEGER PRIMARY KEY,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS probe_files (
        name TEXT PRIMARY KEY,
        size INTEGER NOT NULL,
        sha1 TEXT NOT NULL
      );
    `)
      return await action(database)
    } finally {
      await database.closeAsync()
    }
  })
  databaseQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

export async function verifyDatabase() {
  await withProbeDatabase(async (database) => {
    await database.runAsync('INSERT INTO probe_runs (created_at) VALUES (?)', Date.now())
  })

  return withProbeDatabase(async (reopened) => {
    const result = await reopened.getFirstAsync<{
      count: number
    }>('SELECT COUNT(*) AS count FROM probe_runs')
    if (!result?.count) throw new Error('SQLite no recuperó el registro guardado')
    return result.count
  })
}

export async function getDownloadedAudio() {
  return withProbeDatabase(async (database) => {
    const record = await database.getFirstAsync<{
      size: number
      sha1: string
    }>('SELECT size, sha1 FROM probe_files WHERE name = ?', sampleName)
    if (!record || record.size !== SAMPLE_AUDIO.bytes || record.sha1 !== SAMPLE_AUDIO.sha1)
      return null
    const file = new File(audioDirectory(), sampleName)
    if (!file.exists || file.size !== record.size || (await file.digest('SHA-1')) !== record.sha1)
      return null
    return file.uri
  })
}

export async function downloadSample(
  signal?: AbortSignal,
  onProgress?: (progress: number) => void,
) {
  const existing = await getDownloadedAudio()
  if (existing) {
    onProgress?.(1)
    return existing
  }

  if (Paths.availableDiskSpace < SAMPLE_AUDIO.bytes) throw new Error('Espacio insuficiente')
  const directory = audioDirectory()
  const partial = new File(directory, `${sampleName}.part`)
  const destination = new File(directory, sampleName)
  if (partial.exists) partial.delete()

  try {
    signal?.throwIfAborted()
    const task = File.createDownloadTask(SAMPLE_AUDIO.uri, partial, {
      signal,
      sessionType: 'foreground',
      onProgress: ({ bytesWritten }) =>
        onProgress?.(Math.min(1, bytesWritten / SAMPLE_AUDIO.bytes)),
    })
    const downloaded = await task.downloadAsync()
    signal?.throwIfAborted()
    if (!downloaded || downloaded.size !== SAMPLE_AUDIO.bytes)
      throw new Error('Descarga incompleta')
    const digest = await downloaded.digest('SHA-1')
    if (digest !== SAMPLE_AUDIO.sha1)
      throw new Error('El archivo descargado no coincide con el original')

    if (destination.exists) destination.delete()
    await downloaded.move(destination)
    await withProbeDatabase(async (database) => {
      await database.runAsync(
        'INSERT OR REPLACE INTO probe_files (name, size, sha1) VALUES (?, ?, ?)',
        sampleName,
        SAMPLE_AUDIO.bytes,
        digest,
      )
    })
    onProgress?.(1)
    return destination.uri
  } finally {
    if (partial.exists) partial.delete()
  }
}

// An original short tone sequence makes local playback testable even without internet.
export async function createLocalAudio() {
  const file = new File(audioDirectory(), 'sori-test.wav')
  if (file.exists && file.size > 44) return file.uri
  const rate = 16000
  const seconds = 8
  const frames = rate * seconds
  const bytes = new Uint8Array(44 + frames * 2)
  const view = new DataView(bytes.buffer)
  const label = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++)
      bytes[offset + index] = value.charCodeAt(index)
  }
  label(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  label(8, 'WAVE')
  label(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  label(36, 'data')
  view.setUint32(40, frames * 2, true)
  const notes = [
    261.63,
    329.63,
    392,
    523.25,
  ]
  for (let frame = 0; frame < frames; frame++) {
    const time = frame / rate
    const beat = time % 0.5
    const envelope = Math.min(1, beat / 0.02) * Math.max(0, 1 - beat / 0.5)
    const frequency = notes[Math.floor(time * 2) % notes.length]
    view.setInt16(
      44 + frame * 2,
      Math.round(6500 * envelope * Math.sin(2 * Math.PI * frequency * time)),
      true,
    )
  }
  file.create({
    overwrite: true,
  })
  await file.write(bytes)
  return file.uri
}

export async function configureProbeAudio() {
  await setAudioModeAsync({
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: 'doNotMix',
  })
}

export async function verifyAudioRanges(
  source: CatalogAudioSource,
  signal: AbortSignal,
  onResult: (line: string) => void,
) {
  const url = new URL(source.uri)
  const size = Number(url.searchParams.get('clen'))
  if (!Number.isSafeInteger(size) || size < 2) throw new Error('Tamaño de audio desconocido')

  const chunk = Math.min(65536, Math.floor(size / 2))
  const middle = Math.floor(size / 2)
  // Compare a late request first, then requests on either side of 1 MiB.
  // Recheck the beginning after a rejection on the same signed URL.
  const boundary = 1048576
  const ranges = [
    {
      start: size - 2,
      end: size - 1,
    },
    {
      start: 0,
      end: chunk - 1,
    },
    {
      start: Math.min(middle, boundary / 2),
      end: Math.min(size - 1, Math.min(middle, boundary / 2) + chunk - 1),
    },
    {
      start: boundary - chunk,
      end: boundary - 1,
    },
    {
      start: boundary - 2,
      end: boundary - 1,
    },
    {
      start: boundary - 1,
      end: boundary,
    },
    {
      start: boundary,
      end: boundary + 1,
    },
    {
      start: boundary + 16384,
      end: boundary + 16385,
    },
    {
      start: boundary + 32768,
      end: boundary + 32769,
    },
    {
      start: boundary + chunk,
      end: boundary + chunk + 1,
    },
    {
      start: 0,
      end: undefined,
    },
    {
      start: 0,
      end: chunk - 1,
    },
  ].filter(({ start, end }) => start < size && (end === undefined || end < size))
  onResult(
    `Tamaño: ${size} bytes · ${url.searchParams.get('c')} · PO Token: ${url.searchParams.has('pot') ? 'sí' : 'no'}`,
  )

  for (const { start, end } of ranges) {
    signal.throwIfAborted()
    const range = `bytes=${start}-${end ?? ''}`
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener('abort', abort, {
      once: true,
    })
    const timeout = setTimeout(abort, 15000)
    try {
      const response = await fetch(source.uri, {
        headers: {
          ...source.headers,
          Range: range,
        },
        credentials: 'omit',
        signal: controller.signal,
      })
      const contentRange = response.headers.get('content-range')
      const expectedRange = `bytes ${start}-${end}/${size}`
      let detail = contentRange ? ` · ${contentRange}` : ''
      if (end !== undefined && response.status === 206 && contentRange === expectedRange) {
        const bytes = await response.arrayBuffer()
        detail = ` · ${bytes.byteLength} B recibidos`
      }
      onResult(`${range} · HTTP ${response.status}${detail}`)
    } catch (error) {
      signal.throwIfAborted()
      onResult(`${range} · Error: ${error instanceof Error ? error.name : 'Solicitud fallida'}`)
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      controller.abort()
    }
  }
}

export async function verifySabrPlayback(
  player: AudioPlayer,
  trackId: string,
  signal: AbortSignal,
  onResult: (line: string) => void,
  paced = false,
  mintPoToken?: () => Promise<Uint8Array>,
) {
  const { stream, audioStream, format } = await CatalogService.openSabrAudio(
    trackId,
    signal,
    onResult,
    paced,
    mintPoToken,
  )
  const file = new File(Paths.cache, `sori-sabr-${Date.now()}.m4a`)
  let complete = false
  const abort = () => {
    if (!stream.isAborted && !stream.isErrored) void stream.abort().catch(() => undefined)
  }
  const timeout = setTimeout(abort, paced ? 180000 : 90000)
  signal.addEventListener('abort', abort, {
    once: true,
  })
  let received = 0
  let lastReported = 0
  let transferError: unknown
  try {
    signal.throwIfAborted()
    onResult(`Formato SABR ${format.itag} · ${format.mimeType} · ${format.approxDurationMs} ms`)
    file.create()
    const handle = file.open(FileMode.WriteOnly)
    const reader = audioStream.getReader()
    const startedAt = Date.now()
    if (paced) onResult('SABR · lectura a ritmo de audio con 12 s de prebuffer')
    try {
      while (true) {
        signal.throwIfAborted()
        const { value, done } = await reader.read()
        if (done) break
        const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        await handle.writeBytes(bytes)
        received += bytes.byteLength
        if (received - lastReported >= 262144) {
          lastReported = received
          onResult(`SABR · ${received} bytes recibidos`)
        }
        if (paced && format.bitrate > 0) {
          const readUntil = startedAt + (received * 8000) / format.bitrate - 12000
          while (Date.now() < readUntil) {
            signal.throwIfAborted()
            if (stream.isAborted || stream.isErrored) break
            await new Promise<void>((resolve) => setTimeout(resolve, 250))
          }
        }
      }
      complete = true
    } catch (error) {
      transferError = error
      signal.throwIfAborted()
      if (!received) throw error
      abort()
    } finally {
      clearTimeout(timeout)
      reader.releaseLock()
      handle.close()
    }

    signal.throwIfAborted()
    if (!received) throw new Error('SABR no devolvió segmentos de audio')
    onResult(`SABR ${complete ? 'finalizado' : 'interrumpido'} · ${received} bytes`)
    await normalizeSabrMp4Duration(file)
    onResult('Cabecera de MP4 fragmentado adaptada a AVPlayer')
    const duration = await verifyPlayback(
      player,
      {
        uri: file.uri,
      },
      signal,
      complete,
    )
    onResult(
      complete
        ? `Audio SABR · ${duration} ms · play, pause, seek y finalización`
        : `Audio SABR parcial · play, pause y seek verificados · AVPlayer declara ${duration} ms`,
    )
    if (transferError) throw transferError
    if (format.approxDurationMs > 0 && Math.abs(duration - format.approxDurationMs) > 2000) {
      throw new Error(`Duración inesperada: ${duration} de ${format.approxDurationMs} ms`)
    }
  } catch (error) {
    if (!signal.aborted) onResult(`Bytes SABR recibidos antes de terminar: ${received}`)
    throw error
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    if (!complete) abort()
    try {
      player.pause()
      player.replace(null)
    } finally {
      if (file.exists) file.delete()
    }
  }
}

export async function verifyPlayback(
  player: AudioPlayer,
  source: AudioSource,
  signal?: AbortSignal,
  verifyEnd = true,
) {
  await configureProbeAudio()
  player.pause()
  player.loop = false
  signal?.throwIfAborted()
  player.replace(source)
  let playbackError: string | undefined
  const waitFor = async (condition: () => boolean, description: string) => {
    const deadline = Date.now() + 15000
    while (!condition()) {
      signal?.throwIfAborted()
      if (playbackError) throw new Error(`Error al ${description}: ${playbackError}`)
      if (Date.now() >= deadline) throw new Error(`Tiempo de espera al ${description}`)
      if (player.currentStatus.error) throw new Error(player.currentStatus.error)
      await new Promise<void>((resolve) => setTimeout(resolve, 150))
    }
  }
  let finished = false
  const subscription = player.addListener('playbackStatusUpdate', (status) => {
    if (status.didJustFinish) finished = true
    if (status.error) playbackError = status.error
  })
  try {
    await waitFor(() => player.currentStatus.isLoaded && player.duration > 0, 'cargar audio')
    player.play()
    await waitFor(
      () => player.currentStatus.playing && player.currentTime > 0.3,
      'reproducir audio',
    )
    player.pause()
    await waitFor(() => !player.currentStatus.playing, 'pausar audio')
    const target = Math.min(2, player.duration / 2)
    await player.seekTo(target)
    await waitFor(() => Math.abs(player.currentTime - target) < 0.5, 'ajustar el progreso')
    const durationMs = Math.round(player.duration * 1000)
    if (verifyEnd) {
      await player.seekTo(Math.max(0, player.duration - 0.5))
      player.play()
      await waitFor(() => finished, 'finalizar audio')
    }
    return durationMs
  } finally {
    subscription.remove()
    player.pause()
  }
}
