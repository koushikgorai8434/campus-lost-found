import { Router } from 'express'
import {
  getAbuseReports,
  getAdminActivity,
  getAdminReports,
  getAdminStats,
  moderateItem,
  reconcileAdminMatches,
  reviewAbuseReport,
} from '../controllers/adminController.js'
import { writeActionLimiter } from '../middleware/rateLimiters.js'
import { requireAdmin } from '../middleware/requireAdmin.js'
import { requireAuth } from '../middleware/requireAuth.js'

const adminRoutes = Router()

adminRoutes.use(requireAuth, requireAdmin)

adminRoutes.get('/stats', getAdminStats)
adminRoutes.get('/reports', getAdminReports)
adminRoutes.patch('/items/:id/moderate', writeActionLimiter, moderateItem)
adminRoutes.get('/abuse-reports', getAbuseReports)
adminRoutes.patch('/abuse-reports/:id', writeActionLimiter, reviewAbuseReport)
adminRoutes.get('/activity', getAdminActivity)
adminRoutes.post('/matches/reconcile', writeActionLimiter, reconcileAdminMatches)

export default adminRoutes
