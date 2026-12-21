import { ipKeyGenerator, rateLimit } from 'express-rate-limit'

export const globalApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // Balanced for campus NAT IPs and multi-panel SPA dashboard refreshes; write endpoints remain strictly capped per user below.
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests from this IP. Please try again shortly.',
  },
})

export const writeActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip || '127.0.0.1'),
  message: {
    success: false,
    message: 'Too many write requests. Please wait a few minutes and try again.',
  },
})

export const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Webhook rate limit exceeded.',
  },
})
