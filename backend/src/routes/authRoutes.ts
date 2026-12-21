import { Router } from 'express'
import { getAuthConfig, getMe } from '../controllers/authController.js'
import { requireAuth } from '../middleware/requireAuth.js'

const authRoutes = Router()

authRoutes.get('/config', getAuthConfig)
authRoutes.get('/me', requireAuth, getMe)

export default authRoutes
