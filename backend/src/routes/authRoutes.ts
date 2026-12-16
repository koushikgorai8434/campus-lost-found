import { Router } from 'express'
import { getMe } from '../controllers/authController.js'
import { requireAuth } from '../middleware/requireAuth.js'

const authRoutes = Router()

authRoutes.get('/me', requireAuth, getMe)

export default authRoutes
