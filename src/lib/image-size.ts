import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export interface ImageSize {
  width: number
  height: number
}

function pngSize(buf: Buffer): ImageSize | undefined {
  if (buf.length < 24) return undefined
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return undefined
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

function gifSize(buf: Buffer): ImageSize | undefined {
  if (buf.length < 10) return undefined
  const sig = buf.subarray(0, 6).toString('ascii')
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return undefined
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
}

function jpegSize(buf: Buffer): ImageSize | undefined {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return undefined
  let offset = 2
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1
      continue
    }
    const marker = buf[offset + 1]
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2
      continue
    }
    const size = buf.readUInt16BE(offset + 2)
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) }
    }
    offset += 2 + size
  }
  return undefined
}

function webpSize(buf: Buffer): ImageSize | undefined {
  if (buf.length < 30) return undefined
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF') return undefined
  if (buf.subarray(8, 12).toString('ascii') !== 'WEBP') return undefined
  const kind = buf.subarray(12, 16).toString('ascii')
  if (kind === 'VP8X' && buf.length >= 30) {
    const width = 1 + buf[24] + (buf[25] << 8) + (buf[26] << 16)
    const height = 1 + buf[27] + (buf[28] << 8) + (buf[29] << 16)
    return { width, height }
  }
  if (kind === 'VP8 ' && buf.length >= 30) {
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
  }
  if (kind === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  return undefined
}

/** Pixel size of a same-origin raster under `public/`. Missing files return undefined. */
export function localImageSize(src: string): ImageSize | undefined {
  if (!src || !src.startsWith('/') || src.startsWith('//')) return undefined
  const file = resolve(process.cwd(), 'public', src.slice(1).split('?')[0])
  if (!existsSync(file)) return undefined
  try {
    const buf = readFileSync(file)
    return pngSize(buf) ?? jpegSize(buf) ?? gifSize(buf) ?? webpSize(buf)
  } catch {
    return undefined
  }
}
