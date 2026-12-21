import { Router } from 'express'
import { getMyClaims, reviewClaim } from '../controllers/claimController.js'
import { writeActionLimiter } from '../middleware/rateLimiters.js'
import { requireAuth } from '../middleware/requireAuth.js'

const claimRoutes = Router()

claimRoutes.use(requireAuth)

claimRoutes.get('/mine', getMyClaims)
claimRoutes.patch('/:id/review', writeActionLimiter, reviewClaim)

export default claimRoutes
