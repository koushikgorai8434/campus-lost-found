import sharp from 'sharp'

export type AllowedImageFormat = 'jpeg' | 'png' | 'webp'

export interface SanitizedImageResult {
  buffer: Buffer
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  extension: 'jpg' | 'png' | 'webp'
  width: number
  height: number
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

export function detectImageTypeFromBytes(
  buffer: Buffer
): AllowedImageFormat | null {
  if (buffer.length < 12) return null

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg'
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png'
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp'
  }

  return null
}

export async function sanitizeAndValidateImage(
  inputBuffer: Buffer
): Promise<SanitizedImageResult> {
  if (!inputBuffer || inputBuffer.length === 0) {
    throw new Error('Image file is empty')
  }

  if (inputBuffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Image must be 5 MB or smaller')
  }

  const detected = detectImageTypeFromBytes(inputBuffer)
  if (!detected) {
    throw new Error(
      'Invalid image content. Only real JPEG, PNG, and WebP files are allowed.'
    )
  }

  // Decode, auto-orient via pixels, and re-encode without EXIF/GPS/XMP metadata
  const pipeline = sharp(inputBuffer, { failOn: 'error' }).rotate()
  const metadata = await pipeline.metadata()

  if (!metadata.width || !metadata.height) {
    throw new Error('Unable to read valid image dimensions')
  }

  if (metadata.width > 8000 || metadata.height > 8000) {
    throw new Error('Image dimensions exceed the maximum allowed size')
  }

  let outputBuffer: Buffer
  let mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  let extension: 'jpg' | 'png' | 'webp'

  if (detected === 'jpeg') {
    outputBuffer = await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer()
    mimeType = 'image/jpeg'
    extension = 'jpg'
  } else if (detected === 'png') {
    outputBuffer = await pipeline.png({ compressionLevel: 8 }).toBuffer()
    mimeType = 'image/png'
    extension = 'png'
  } else {
    outputBuffer = await pipeline.webp({ quality: 88 }).toBuffer()
    mimeType = 'image/webp'
    extension = 'webp'
  }

  if (outputBuffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Processed image exceeds the 5 MB limit')
  }

  return {
    buffer: outputBuffer,
    mimeType,
    extension,
    width: metadata.width,
    height: metadata.height,
  }
}
