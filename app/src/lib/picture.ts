import { ACCOUNT } from '@shared/account'

/**
 * Turns a picked image file into a small square JPEG for the profile: cropped
 * to the middle, 256 px, so it uploads quickly and looks sharp in the chat.
 * Rejects when the browser cannot read the file as an image.
 */
export async function squarePicture(file: Blob, size: number = ACCOUNT.pictureSize): Promise<Blob> {
  // follows the EXIF orientation of phone photos
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    const side = Math.min(bitmap.width, bitmap.height)
    if (!side) throw new Error('empty image')
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    // transparent PNGs get a white background instead of black
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, size, size)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size)
    for (const quality of [0.86, 0.72, 0.55]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob && blob.size <= ACCOUNT.maxPictureBytes) return blob
    }
    throw new Error('picture too large')
  } finally {
    bitmap.close()
  }
}
