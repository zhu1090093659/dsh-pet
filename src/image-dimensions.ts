
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export interface ImageDimensions {
  width: number
  height: number
}

function pngDimensions(buf: Buffer): ImageDimensions | undefined {
  if (buf.length < 24) return undefined
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return undefined
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return undefined
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

function webpDimensions(buf: Buffer): ImageDimensions | undefined {
  if (buf.length < 21) return undefined
  if (buf.toString('ascii', 0, 4) !== 'RIFF') return undefined
  if (buf.toString('ascii', 8, 12) !== 'WEBP') return undefined
  const fourcc = buf.toString('ascii', 12, 16)
  if (fourcc === 'VP8X') {
    if (buf.length < 30) return undefined
    return {
      width: 1 + buf.readUIntLE(24, 3),
      height: 1 + buf.readUIntLE(27, 3),
    }
  }
  if (fourcc === 'VP8L') {
    if (buf.length < 25) return undefined
    const bits = buf.readUInt32LE(21)
    return {
      width: 1 + (bits & 0x3fff),
      height: 1 + ((bits >>> 14) & 0x3fff),
    }
  }
  if (fourcc === 'VP8 ') {
    if (buf.length < 30) return undefined
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    }
  }
  return undefined
}

export function imageDimensions(buf: Buffer): ImageDimensions | undefined {
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF') return webpDimensions(buf)
  return pngDimensions(buf)
}
