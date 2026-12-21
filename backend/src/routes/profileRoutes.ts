import { Router } from 'express'
import { getMyProfile, updateMyProfile } from '../controllers/profileController.js'
import { writeActionLimiter } from '../middleware/rateLimiters.js'
import { requireAuth } from '../middleware/requireAuth.js'

const profileRoutes = Router()

profileRoutes.use(requireAuth)

profileRoutes.get('/', getMyProfile)
profileRoutes.patch('/', writeActionLimiter, updateMyProfile)

export default profileRoutes
