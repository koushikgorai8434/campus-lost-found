import type { Request, Response } from 'express'
import { createUserSupabaseClient, supabaseAdmin } from '../config/supabase.js'
import { profileUpdateSchema } from '../schemas/v1Schema.js'

export async function getMyProfile(req: Request, res: Response): Promise<void> {
  if (!req.user || !req.accessToken) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  const supabase = createUserSupabaseClient(req.accessToken)

  try {
    const { data: profileRow } = await supabase
      .schema('public')
      .from('profiles')
      .select('id, full_name, email, created_at')
      .eq('id', req.user.id)
      .maybeSingle()

    res.status(200).json({
      success: true,
      profile: {
        id: req.user.id,
        full_name: profileRow?.full_name ?? req.user.fullName,
        email: profileRow?.email ?? req.user.email,
        isAdmin: req.user.isAdmin,
        created_at: profileRow?.created_at ?? null,
      },
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to load student profile',
    })
  }
}

export async function updateMyProfile(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user || !req.accessToken) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  const parsedBody = profileUpdateSchema.safeParse(req.body)
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      message: parsedBody.error.issues[0]?.message ?? 'Invalid profile data',
    })
    return
  }

  const supabase = createUserSupabaseClient(req.accessToken)

  try {
    await supabase
      .schema('public')
      .from('profiles')
      .update({ full_name: parsedBody.data.full_name })
      .eq('id', req.user.id)

    await supabaseAdmin.auth.admin.updateUserById(req.user.id, {
      user_metadata: {
        full_name: parsedBody.data.full_name,
      },
    })

    res.status(200).json({
      success: true,
      profile: {
        id: req.user.id,
        full_name: parsedBody.data.full_name,
        email: req.user.email,
        isAdmin: req.user.isAdmin,
      },
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to update student profile',
    })
  }
}
