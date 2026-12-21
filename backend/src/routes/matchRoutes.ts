import { Router } from 'express'
import {
  getMyMatches,
  refreshMyMatches,
  updateMatchStatus,
} from '../controllers/matchController.js'
import { writeActionLimiter } from '../middleware/rateLimiters.js'
import { requireAuth } from '../middleware/requireAuth.js'

const matchRoutes = Router()

matchRoutes.use(requireAuth)

matchRoutes.get('/mine', getMyMatches)
matchRoutes.post('/refresh', writeActionLimiter, refreshMyMatches)
matchRoutes.patch('/:id/status', writeActionLimiter, updateMatchStatus)

export default matchRoutes
