import { Router } from 'express'
import multer from 'multer'
import { uploadItemPhoto } from '../controllers/uploadController.js'
import { writeActionLimiter } from '../middleware/rateLimiters.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { MAX_IMAGE_BYTES } from '../services/imageValidationService.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_BYTES,
    files: 1,
  },
})

const uploadRoutes = Router()

uploadRoutes.use(requireAuth)
uploadRoutes.post(
  '/item-image',
  writeActionLimiter,
  upload.single('photo'),
  uploadItemPhoto
)

export default uploadRoutes
