import type { NextFunction, Request, Response } from 'express'
import { env } from '../config/env.js'
import { createUserSupabaseClient, supabaseAdmin } from '../config/supabase.js'

export interface AuthenticatedUser {
  id: string
  email: string | null
  fullName: string | null
  isAdmin: boolean
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser
      accessToken?: string
      rawBody?: string
    }
  }
}

export function isAllowedCampusEmail(
  email: string | null | undefined,
  allowedDomains: string[]
): boolean {
  if (allowedDomains.length === 0) return true
  if (!email || !email.includes('@')) return false
  const domain = email.split('@').pop()?.trim().toLowerCase()
  if (!domain) return false
  return allowedDomains.includes(domain)
}

export async function resolveIsAdmin(
  userId: string,
  accessToken: string,
  appMetadata: Record<string, unknown> | undefined
): Promise<boolean> {
  if (appMetadata?.role === 'admin') {
    return true
  }

  // Primary lookup: use the verified caller's request-scoped JWT client.
  // public.user_roles grants SELECT to authenticated with RLS (auth.uid() = user_id),
  // so this succeeds even when service_role lacks explicit table grants.
  try {
    const userClient = createUserSupabaseClient(accessToken)
    const { data, error } = await userClient
      .schema('public')
      .from('user_roles')
      .select('role')
      .eq('user_id', userId)
      .maybeSingle()

    if (!error) {
      if (data?.role?.trim().toLowerCase() === 'admin') {
        return true
      }
      return false
    }
  } catch {
    // Fall through to admin client fallback check
  }

  try {
    const { data, error } = await supabaseAdmin
      .schema('public')
      .from('user_roles')
      .select('role')
      .eq('user_id', userId)
      .maybeSingle()

    if (!error && data?.role?.trim().toLowerCase() === 'admin') {
      return true
    }
  } catch {
    // Table may not exist yet before migration 0005 is applied
  }

  return false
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

    const email = data.user.email ?? null
    if (!isAllowedCampusEmail(email, env.allowedEmailDomains)) {
      res.status(403).json({
        success: false,
        message: 'Access restricted to verified campus email addresses',
      })
      return
    }

    const rawFullName = data.user.user_metadata?.full_name
    const fullName = typeof rawFullName === 'string' ? rawFullName : null
    const isAdmin = await resolveIsAdmin(
      data.user.id,
      token,
      data.user.app_metadata as Record<string, unknown> | undefined
    )

    req.user = {
      id: data.user.id,
      email,
      fullName,
      isAdmin,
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
