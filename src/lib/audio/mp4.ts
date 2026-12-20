import { type File, FileMode } from 'expo-file-system'

function* mp4Boxes(view: DataView, start: number, end: number) {
  for (let offset = start; offset + 8 <= end; ) {
    let size = view.getUint32(offset)
    const type = String.fromCharCode(
      view.getUint8(offset + 4),
      view.getUint8(offset + 5),
      view.getUint8(offset + 6),
      view.getUint8(offset + 7),
    )
    let headerSize = 8
    if (size === 1) {
      if (offset + 16 > end || view.getUint32(offset + 8) !== 0) return
      size = view.getUint32(offset + 12)
      headerSize = 16
    }
    if (size < headerSize || offset + size > end) return
    yield {
      type,
      start: offset + headerSize,
      end: offset + size,
    }
    offset += size
  }
}

export async function normalizeSabrMp4Duration(file: File) {
  const handle = file.open(FileMode.ReadWrite)
  try {
    const bytes = await handle.readBytes(65536)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const movie = [
      ...mp4Boxes(view, 0, view.byteLength),
    ].find(({ type }) => type === 'moov')
    if (!movie) throw new Error('No se encontró la cabecera MP4 del audio SABR')
    const movieBoxes = [
      ...mp4Boxes(view, movie.start, movie.end),
    ]
    if (!movieBoxes.some(({ type }) => type === 'mvex')) {
      throw new Error('El archivo SABR no contiene una cabecera MP4 fragmentada')
    }

    // SABR declares the complete track duration in the initialization headers.
    // AVPlayer adds that duration to the received fragments. Let it derive the
    // actual duration from the fragments while retaining the original timescales.
    function zeroDuration(box: { type: string; start: number; end: number }) {
      const version = view.getUint8(box.start)
      if (version !== 0 && version !== 1) throw new Error('Versión de cabecera MP4 incompatible')
      const offset =
        box.start + (box.type === 'tkhd' ? (version === 1 ? 28 : 20) : version === 1 ? 24 : 16)
      const width = version === 1 ? 8 : 4
      if (offset + width > box.end) throw new Error('Cabecera MP4 incompleta')
      view.setUint32(offset, 0)
      if (version === 1) view.setUint32(offset + 4, 0)
    }

    for (const box of movieBoxes) {
      if (box.type === 'mvhd') zeroDuration(box)
      if (box.type !== 'trak') continue
      for (const child of mp4Boxes(view, box.start, box.end)) {
        if (child.type === 'tkhd') zeroDuration(child)
        if (child.type !== 'mdia') continue
        for (const mediaBox of mp4Boxes(view, child.start, child.end)) {
          if (mediaBox.type === 'mdhd') zeroDuration(mediaBox)
        }
      }
    }
    handle.offset = 0
    await handle.writeBytes(bytes.subarray(0, movie.end))
  } finally {
    handle.close()
  }
}
