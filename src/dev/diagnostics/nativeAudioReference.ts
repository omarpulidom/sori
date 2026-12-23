import { File, FileMode } from 'expo-file-system'
import { normalizeSabrMp4Duration } from '@/lib/audio/mp4'
import { type AudioSupplySnapshot, audioCacheDirectory } from '@/lib/audio/nativeAudioRegistry'

let sequence = 0

function referenceFile() {
  return new File(audioCacheDirectory, `verification-${Date.now()}-${++sequence}.m4a`)
}

export async function verifyNativeInitialization(sourceId: string, original: Uint8Array) {
  const reference = referenceFile()
  try {
    reference.create()
    await reference.write(original)
    await normalizeSabrMp4Duration(reference)
    const native = new File(audioCacheDirectory, sourceId, 'init.mp4')
    if (!reference.md5 || reference.md5 !== native.md5 || reference.size !== native.size)
      throw new Error('Normalización MP4 nativa distinta de la referencia')
  } finally {
    if (reference.exists) reference.delete()
  }
}

export async function verifyNativeAssembly(snapshot: AudioSupplySnapshot, native: File) {
  const { sourceId, downloaded } = snapshot
  if (!sourceId || downloaded.length !== 1)
    throw new Error('No hay un intervalo completo para comparar')
  const range = downloaded[0]
  const reference = referenceFile()
  try {
    reference.create()
    const output = reference.open(FileMode.WriteOnly)
    try {
      const init = new File(audioCacheDirectory, sourceId, 'init.mp4')
      await output.writeBytes(await init.bytes())
      for (let number = range.firstSegment; number <= range.lastSegment; number++) {
        const segment = new File(audioCacheDirectory, sourceId, `segment-${number}.m4s`)
        await output.writeBytes(await segment.bytes())
      }
    } finally {
      output.close()
    }
    if (!reference.md5 || reference.md5 !== native.md5 || reference.size !== native.size)
      throw new Error('El M4A nativo difiere del ensamblado JavaScript')
  } finally {
    if (reference.exists) reference.delete()
  }
}
