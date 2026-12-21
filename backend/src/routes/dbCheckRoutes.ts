import { Router } from 'express'
import { checkDatabase } from '../controllers/dbCheckController.js'
import { requireAuth } from '../middleware/requireAuth.js'

const dbCheckRoutes = Router()

dbCheckRoutes.get('/', requireAuth, checkDatabase)

export default dbCheckRoutes
