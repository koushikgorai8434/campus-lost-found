import type { NextFunction, Request, Response } from 'express'
import { supabaseAdmin } from '../config/supabase.js'

export interface AuthenticatedUser {
  id: string
  email: string | null
  fullName: string | null
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser
      accessToken?: string
    }
  }
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization

  if (!authHeader) {
    res.status(401).json({
      success: false,
      message: 'Authentication required',
    })
    return
  }

  const match = /^Bearer\s+(.+)$/i.exec(authHeader)
  const token = match?.[1]?.trim()

  if (!token) {
    res.status(401).json({
      success: false,
      message: 'Authentication required',
    })
    return
  }

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token)

    if (error || !data.user) {
      res.status(401).json({
        success: false,
        message: 'Invalid or expired authentication token',
      })
      return
    }

    const rawFullName = data.user.user_metadata?.full_name
    const fullName = typeof rawFullName === 'string' ? rawFullName : null

    req.user = {
      id: data.user.id,
      email: data.user.email ?? null,
      fullName,
    }
    req.accessToken = token

    next()
  } catch {
    res.status(401).json({
      success: false,
      message: 'Invalid or expired authentication token',
    })
  }
}
