import type { Request, Response } from 'express'
import { env } from '../config/env.js'

export function getMe(req: Request, res: Response): void {
  if (!req.user) {
    res.status(401).json({
      success: false,
      message: 'Authentication required',
    })
    return
  }

  res.status(200).json({
    success: true,
    user: {
      id: req.user.id,
      email: req.user.email,
      fullName: req.user.fullName,
      isAdmin: req.user.isAdmin,
    },
  })
}

export function getAuthConfig(_req: Request, res: Response): void {
  res.status(200).json({
    success: true,
    allowedEmailDomains: env.allowedEmailDomains,
    aiProviderConfigured: env.aiProvider !== 'none' && Boolean(env.aiApiKey),
    emailProviderConfigured:
      env.emailProvider !== 'none' &&
      Boolean(env.emailApiKey) &&
      Boolean(env.emailFrom),
    automationConfigured:
      Boolean(env.n8nWebhookUrl) && Boolean(env.n8nWebhookSecret),
  })
}
