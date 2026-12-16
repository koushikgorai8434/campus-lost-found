import { Router } from 'express'
import { checkDatabase } from '../controllers/dbCheckController.js'

const dbCheckRoutes = Router()

dbCheckRoutes.get('/', checkDatabase)

export default dbCheckRoutes
