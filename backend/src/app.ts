import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { env } from './config/env.js'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js'
import { globalApiLimiter } from './middleware/rateLimiters.js'
import adminRoutes from './routes/adminRoutes.js'
import authRoutes from './routes/authRoutes.js'
import claimRoutes from './routes/claimRoutes.js'
import dbCheckRoutes from './routes/dbCheckRoutes.js'
import healthRoutes from './routes/healthRoutes.js'
import itemRoutes from './routes/itemRoutes.js'
import matchRoutes from './routes/matchRoutes.js'
import notificationRoutes from './routes/notificationRoutes.js'
import profileRoutes from './routes/profileRoutes.js'
import uploadRoutes from './routes/uploadRoutes.js'
import webhookRoutes from './routes/webhookRoutes.js'

const app = express()

if (env.trustProxy) {
  app.set('trust proxy', 1)
}

app.disable('x-powered-by')
app.use(helmet())
app.use(
  cors({
    origin: env.corsOrigins,
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
)
app.use(
  express.json({
    limit: '16kb',
    verify: (req, _res, buf) => {
      ;(req as express.Request).rawBody = buf.toString('utf8')
    },
  })
)
app.use('/api', globalApiLimiter)

app.use('/api/health', healthRoutes)
app.use('/api/db-check', dbCheckRoutes)
app.use('/api/auth', authRoutes)
app.use('/api/uploads', uploadRoutes)
app.use('/api/items', itemRoutes)
app.use('/api/claims', claimRoutes)
app.use('/api/matches', matchRoutes)
app.use('/api/notifications', notificationRoutes)
app.use('/api/profile', profileRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/webhooks', webhookRoutes)

app.use(notFoundHandler)
app.use(errorHandler)

export default app
