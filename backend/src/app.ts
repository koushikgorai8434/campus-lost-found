import cors from 'cors'
import express from 'express'
import { env } from './config/env.js'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js'
import authRoutes from './routes/authRoutes.js'
import dbCheckRoutes from './routes/dbCheckRoutes.js'
import healthRoutes from './routes/healthRoutes.js'
import itemRoutes from './routes/itemRoutes.js'

const app = express()

app.use(
  cors({
    origin: env.corsOrigin,
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
)
app.use(express.json())

app.use('/api/health', healthRoutes)
app.use('/api/db-check', dbCheckRoutes)
app.use('/api/auth', authRoutes)
app.use('/api/items', itemRoutes)

app.use(notFoundHandler)
app.use(errorHandler)

export default app
