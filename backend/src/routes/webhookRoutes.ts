import { Router } from 'express'
import {
  handleMatchResultsWebhook,
  handleNotifyWebhook,
  handleOpenRemindersWebhook,
} from '../controllers/webhookController.js'
import { webhookLimiter } from '../middleware/rateLimiters.js'
import { verifyWebhookSignature } from '../middleware/verifyWebhookSignature.js'

const webhookRoutes = Router()

webhookRoutes.use(webhookLimiter, verifyWebhookSignature)

webhookRoutes.post('/n8n/match-results', handleMatchResultsWebhook)
webhookRoutes.post('/n8n/notify', handleNotifyWebhook)
webhookRoutes.post('/n8n/reminders', handleOpenRemindersWebhook)

export default webhookRoutes
