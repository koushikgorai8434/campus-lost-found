import crypto from 'node:crypto'
import type { Request, Response } from 'express'
import { createUserSupabaseClient } from '../config/supabase.js'
import { sanitizeAndValidateImage } from '../services/imageValidationService.js'

const ITEM_IMAGES_BUCKET = 'item-images'

export async function uploadItemPhoto(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user || !req.accessToken) {
    res.status(401).json({
      success: false,
      message: 'Authentication required',
    })
    return
  }

  if (!req.file || !req.file.buffer) {
    res.status(400).json({
      success: false,
      message: 'Please attach an image file under field name "photo"',
    })
    return
  }

  try {
    const sanitized = await sanitizeAndValidateImage(req.file.buffer)
    const filePath = `${req.user.id}/${crypto.randomUUID()}.${sanitized.extension}`
    const supabase = createUserSupabaseClient(req.accessToken)

    const { data, error } = await supabase.storage
      .from(ITEM_IMAGES_BUCKET)
      .upload(filePath, sanitized.buffer, {
        cacheControl: '3600',
        contentType: sanitized.mimeType,
        upsert: false,
      })

    if (error || !data?.path) {
      console.error('Storage upload failed during item image proxy.')
      res.status(502).json({
        success: false,
        message: 'Unable to store uploaded image',
      })
      return
    }

    res.status(201).json({
      success: true,
      image_path: data.path,
      metadataStripped: true,
      mimeType: sanitized.mimeType,
      width: sanitized.width,
      height: sanitized.height,
    })
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Invalid image upload'
    res.status(400).json({
      success: false,
      message,
    })
  }
}
