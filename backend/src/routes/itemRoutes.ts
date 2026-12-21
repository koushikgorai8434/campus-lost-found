import { Router } from 'express'
import {
  getItemClaims,
  submitItemClaim,
} from '../controllers/claimController.js'
import {
  closeOpenItem,
  confirmItemRecovery,
  createItem,
  deleteItem,
  getItemById,
  listItems,
  listMyItems,
  recomputeItemMatches,
  reportItemAbuse,
  updateItem,
} from '../controllers/itemController.js'
import { writeActionLimiter } from '../middleware/rateLimiters.js'
import { requireAuth } from '../middleware/requireAuth.js'

const itemRoutes = Router()

itemRoutes.use(requireAuth)

itemRoutes.get('/', listItems)
itemRoutes.get('/mine', listMyItems)
itemRoutes.get('/:id', getItemById)
itemRoutes.post('/', writeActionLimiter, createItem)
itemRoutes.patch('/:id', writeActionLimiter, updateItem)
itemRoutes.delete('/:id', writeActionLimiter, deleteItem)
itemRoutes.post('/:id/close', writeActionLimiter, closeOpenItem)
itemRoutes.post('/:id/confirm-recovery', writeActionLimiter, confirmItemRecovery)
itemRoutes.post('/:id/matches/recompute', writeActionLimiter, recomputeItemMatches)
itemRoutes.post('/:id/abuse', writeActionLimiter, reportItemAbuse)
itemRoutes.get('/:id/claims', getItemClaims)
itemRoutes.post('/:id/claims', writeActionLimiter, submitItemClaim)

export default itemRoutes
