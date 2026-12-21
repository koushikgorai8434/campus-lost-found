import type { Request, Response } from 'express'
import { supabaseAdmin } from '../config/supabase.js'
import {
  webhookMatchResultsSchema,
  webhookNotifySchema,
} from '../schemas/v1Schema.js'
import {
  runMatchingForItem,
  type MatchableItem,
} from '../services/matchingService.js'
import { createNotificationSafe } from '../services/notificationService.js'

export async function handleMatchResultsWebhook(
  req: Request,
  res: Response
): Promise<void> {
  const parsed = webhookMatchResultsSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid match webhook payload',
    })
    return
  }

  try {
    const { data: item, error } = await supabaseAdmin
      .schema('public')
      .from('items')
      .select(
        'id, user_id, type, status, title, description, category, location, occurred_at, created_at'
      )
      .eq('id', parsed.data.item_id)
      .maybeSingle()

    if (error || !item) {
      res.status(404).json({ success: false, message: 'Item not found' })
      return
    }

    const summary = await runMatchingForItem(item as MatchableItem)
    res.status(200).json({
      success: true,
      summary,
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Failed to process match webhook',
    })
  }
}

export async function handleNotifyWebhook(
  req: Request,
  res: Response
): Promise<void> {
  const parsed = webhookNotifySchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid notification webhook payload',
    })
    return
  }

  const result = await createNotificationSafe({
    userId: parsed.data.user_id,
    type: parsed.data.type,
    title: parsed.data.title,
    message: parsed.data.message,
    relatedItemId: parsed.data.related_item_id ?? null,
    relatedClaimId: parsed.data.related_claim_id ?? null,
    eventKey: parsed.data.event_key ?? null,
    sendEmail: true,
  })

  res.status(200).json({
    success: true,
    result,
  })
}

export async function handleOpenRemindersWebhook(
  _req: Request,
  res: Response
): Promise<void> {
  try {
    const sevenDaysAgo = new Date(
      Date.now() - 7 * 24 * 60 * 60 * 1000
    ).toISOString()

    const { data: staleOpenItems, error } = await supabaseAdmin
      .schema('public')
      .from('items')
      .select('id, user_id, title, type')
      .eq('status', 'open')
      .lt('created_at', sevenDaysAgo)
      .limit(50)

    if (error) {
      res.status(500).json({
        success: false,
        message: 'Unable to fetch open items for reminders',
      })
      return
    }

    const weekBucket = new Date().toISOString().slice(0, 10)
    let reminded = 0

    for (const item of staleOpenItems ?? []) {
      const notif = await createNotificationSafe({
        userId: item.user_id as string,
        type: 'item_status_changed',
        title: `Reminder: "${item.title}" is still open`,
        message:
          'Check AI Potential Matches or close this report if the item has already been recovered.',
        relatedItemId: item.id as string,
        eventKey: `reminder:${item.id}:${weekBucket}`,
      })
      if (notif.created) reminded += 1
    }

    res.status(200).json({
      success: true,
      checked: staleOpenItems?.length ?? 0,
      reminded,
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Failed to process scheduled reminders',
    })
  }
}
