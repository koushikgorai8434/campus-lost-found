import { Router } from 'express'
import {
  getMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../controllers/notificationController.js'
import { writeActionLimiter } from '../middleware/rateLimiters.js'
import { requireAuth } from '../middleware/requireAuth.js'

const notificationRoutes = Router()

notificationRoutes.use(requireAuth)

notificationRoutes.get('/', getMyNotifications)
notificationRoutes.patch('/read-all', writeActionLimiter, markAllNotificationsRead)
notificationRoutes.patch('/:id/read', writeActionLimiter, markNotificationRead)

export default notificationRoutes
