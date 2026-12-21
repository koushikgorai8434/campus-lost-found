import type { Request, Response } from 'express'
import { createUserSupabaseClient } from '../config/supabase.js'
import { uuidParamSchema } from '../schemas/v1Schema.js'

function isMissingTableError(code?: string): boolean {
  return code === '42P01' || code === 'PGRST205'
}

export async function getMyNotifications(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user || !req.accessToken) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  const supabase = createUserSupabaseClient(req.accessToken)

  try {
    const { data, error } = await supabase
      .schema('public')
      .from('notifications')
      .select(
        'id, type, title, message, related_item_id, related_claim_id, is_read, read_at, created_at'
      )
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .limit(50)

    if (error) {
      if (isMissingTableError(error.code)) {
        res.status(200).json({
          success: true,
          notifications: [],
          unreadCount: 0,
          migrationPending: true,
        })
        return
      }
      res.status(500).json({
        success: false,
        message: 'Unable to load notifications',
      })
      return
    }

    const list = data ?? []
    const unreadCount = list.filter((n) => !n.is_read).length

    res.status(200).json({
      success: true,
      notifications: list,
      unreadCount,
      migrationPending: false,
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to load notifications',
    })
  }
}

export async function markNotificationRead(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user || !req.accessToken) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  const parsedParams = uuidParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({ success: false, message: 'Invalid notification ID' })
    return
  }

  const supabase = createUserSupabaseClient(req.accessToken)

  try {
    const { data, error } = await supabase
      .schema('public')
      .from('notifications')
      .update({
        is_read: true,
        read_at: new Date().toISOString(),
      })
      .eq('id', parsedParams.data.id)
      .eq('user_id', req.user.id)
      .select('id, is_read, read_at')
      .maybeSingle()

    if (error) {
      if (isMissingTableError(error.code)) {
        res.status(503).json({
          success: false,
          message:
            'Notifications table is not installed yet. Apply migration 202612180004_notifications_table.sql.',
        })
        return
      }
      res.status(500).json({
        success: false,
        message: 'Unable to update notification',
      })
      return
    }

    if (!data) {
      res.status(404).json({
        success: false,
        message: 'Notification not found',
      })
      return
    }

    res.status(200).json({
      success: true,
      notification: data,
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to update notification',
    })
  }
}

export async function markAllNotificationsRead(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user || !req.accessToken) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  const supabase = createUserSupabaseClient(req.accessToken)

  try {
    const { error } = await supabase
      .schema('public')
      .from('notifications')
      .update({
        is_read: true,
        read_at: new Date().toISOString(),
      })
      .eq('user_id', req.user.id)
      .eq('is_read', false)

    if (error) {
      if (isMissingTableError(error.code)) {
        res.status(503).json({
          success: false,
          message:
            'Notifications table is not installed yet. Apply migration 202612180004_notifications_table.sql.',
        })
        return
      }
      res.status(500).json({
        success: false,
        message: 'Unable to mark notifications as read',
      })
      return
    }

    res.status(200).json({
      success: true,
      message: 'All notifications marked as read',
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to mark notifications as read',
    })
  }
}
