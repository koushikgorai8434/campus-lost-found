import { supabase } from './supabase'

export const ITEM_IMAGES_BUCKET = 'item-images'
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024
export const SIGNED_URL_EXPIRES_IN_SECONDS = 3600

const ALLOWED_IMAGE_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

const signedUrlCache = new Map()

export function validateImageFile(file) {
  if (!file) {
    return { valid: false, error: 'Please select an image file.' }
  }

  const extension = ALLOWED_IMAGE_EXTENSIONS[file.type]
  if (!extension) {
    return {
      valid: false,
      error: 'Only JPEG, PNG, and WebP images are supported.',
    }
  }

  if (file.size <= 0) {
    return { valid: false, error: 'Selected image file is empty.' }
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    return {
      valid: false,
      error: 'Image size must be 5 MB or smaller.',
    }
  }

  return { valid: true, extension }
}

export async function uploadItemImage(file) {
  const validation = validateImageFile(file)
  if (!validation.valid) {
    throw new Error(validation.error)
  }

  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession()
  const userId = sessionData?.session?.user?.id

  if (sessionError || !userId) {
    throw new Error('Please sign in before uploading an item photo.')
  }

  const filePath = `${userId}/${crypto.randomUUID()}.${validation.extension}`

  const { data, error } = await supabase.storage
    .from(ITEM_IMAGES_BUCKET)
    .upload(filePath, file, {
      cacheControl: '3600',
      contentType: file.type,
      upsert: false,
    })

  if (error || !data?.path) {
    throw new Error(
      error?.message || 'Unable to upload item photo. Please try again.'
    )
  }

  return data.path
}

export async function getSignedImageUrl(
  path,
  expiresIn = SIGNED_URL_EXPIRES_IN_SECONDS,
  forceRefresh = false
) {
  if (!path) return null

  const now = Date.now()
  const cached = signedUrlCache.get(path)

  if (!forceRefresh && cached && cached.expiresAt > now + 30_000) {
    return cached.url
  }

  try {
    const { data, error } = await supabase.storage
      .from(ITEM_IMAGES_BUCKET)
      .createSignedUrl(path, expiresIn)

    if (error || !data?.signedUrl) {
      signedUrlCache.delete(path)
      return null
    }

    signedUrlCache.set(path, {
      url: data.signedUrl,
      expiresAt: now + expiresIn * 1000,
    })

    return data.signedUrl
  } catch {
    signedUrlCache.delete(path)
    return null
  }
}

export function invalidateSignedImageUrl(path) {
  if (path) {
    signedUrlCache.delete(path)
  }
}

export async function removeItemImage(path) {
  if (!path) return { removed: false }

  invalidateSignedImageUrl(path)

  try {
    const { error } = await supabase.storage
      .from(ITEM_IMAGES_BUCKET)
      .remove([path])

    return { removed: !error }
  } catch {
    return { removed: false }
  }
}
