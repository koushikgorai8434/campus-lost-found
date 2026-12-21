import type { Request, Response } from 'express'
import { supabaseAdmin } from '../config/supabase.js'
import {
  adminAbuseReviewSchema,
  adminModerateItemSchema,
  uuidParamSchema,
} from '../schemas/v1Schema.js'
import {
  expireMatchesForItem,
  reconcileAllOpenMatches,
} from '../services/matchingService.js'
import { createNotificationSafe } from '../services/notificationService.js'

async function writeAuditLog(
  adminId: string,
  action: string,
  targetType: string,
  targetId: string,
  details: Record<string, unknown>
): Promise<void> {
  try {
    await supabaseAdmin.schema('public').from('admin_audit_logs').insert({
      admin_id: adminId,
      action,
      target_type: targetType,
      target_id: targetId,
      details,
    })
  } catch {
    // Migration 0005 may not be applied yet
  }
}

export async function getAdminStats(
  _req: Request,
  res: Response
): Promise<void> {
  try {
    const [itemsRes, claimsRes, matchesRes, abuseRes, webhookRes] =
      await Promise.all([
        supabaseAdmin.schema('public').from('items').select('type, status'),
        supabaseAdmin.schema('public').from('claims').select('status'),
        supabaseAdmin.schema('public').from('ai_matches').select('status'),
        supabaseAdmin.schema('public').from('abuse_reports').select('status'),
        supabaseAdmin.schema('public').from('webhook_events').select('status'),
      ])

    const items = itemsRes.data ?? []
    const claims = claimsRes.data ?? []
    const matches = matchesRes.data ?? []
    const abuse = abuseRes.error ? [] : (abuseRes.data ?? [])
    const webhooks = webhookRes.error ? [] : (webhookRes.data ?? [])

    res.status(200).json({
      success: true,
      stats: {
        totalItems: items.length,
        openItems: items.filter((i) => i.status === 'open').length,
        claimedItems: items.filter((i) => i.status === 'claimed').length,
        resolvedItems: items.filter((i) => i.status === 'resolved').length,
        closedItems: items.filter((i) => i.status === 'closed').length,
        totalClaims: claims.length,
        pendingClaims: claims.filter((c) => c.status === 'pending').length,
        approvedClaims: claims.filter((c) => c.status === 'approved').length,
        totalMatches: matches.length,
        suggestedMatches: matches.filter((m) => m.status === 'suggested').length,
        openAbuseReports: abuse.filter((a) => a.status === 'open').length,
        failedWebhooks: webhooks.filter((w) => w.status === 'failed').length,
      },
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to load admin statistics',
    })
  }
}

export async function getAdminReports(
  _req: Request,
  res: Response
): Promise<void> {
  try {
    const { data, error } = await supabaseAdmin
      .schema('public')
      .from('items')
      .select(
        'id, type, status, title, category, location, image_path, created_at'
      )
      .order('created_at', { ascending: false })
      .limit(50)

    if (error) {
      res.status(500).json({
        success: false,
        message: 'Unable to load reports for moderation',
      })
      return
    }

    res.status(200).json({
      success: true,
      reports: data ?? [],
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to load reports for moderation',
    })
  }
}

export async function moderateItem(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  const parsedParams = uuidParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({ success: false, message: 'Invalid item ID' })
    return
  }

  const parsedBody = adminModerateItemSchema.safeParse(req.body)
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      message: parsedBody.error.issues[0]?.message ?? 'Invalid moderation action',
    })
    return
  }

  const nextStatus = parsedBody.data.action === 'close' ? 'closed' : 'open'

  try {
    const { data: existing } = await supabaseAdmin
      .schema('public')
      .from('items')
      .select('id, user_id, title, status')
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    if (!existing) {
      res.status(404).json({ success: false, message: 'Item not found' })
      return
    }

    const { data: updated, error } = await supabaseAdmin
      .schema('public')
      .from('items')
      .update({ status: nextStatus })
      .eq('id', parsedParams.data.id)
      .select('id, title, status, type')
      .single()

    if (error || !updated) {
      res.status(500).json({
        success: false,
        message: 'Unable to update report status',
      })
      return
    }

    if (nextStatus === 'closed') {
      await expireMatchesForItem(existing.id as string)
    }

    await writeAuditLog(
      req.user.id,
      `item_${parsedBody.data.action}`,
      'item',
      existing.id as string,
      {
        previous_status: existing.status,
        next_status: nextStatus,
        reason: parsedBody.data.reason,
      }
    )

    await createNotificationSafe({
      userId: existing.user_id as string,
      type: 'moderation_notice',
      title: `Moderation update for "${existing.title}"`,
      message: `An administrator set your report status to "${nextStatus}". Reason: ${parsedBody.data.reason}`,
      relatedItemId: existing.id as string,
      eventKey: `mod:${existing.id}:${nextStatus}:${Date.now()}`,
    })

    res.status(200).json({
      success: true,
      item: updated,
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to moderate item',
    })
  }
}

export async function getAbuseReports(
  _req: Request,
  res: Response
): Promise<void> {
  try {
    const { data, error } = await supabaseAdmin
      .schema('public')
      .from('abuse_reports')
      .select(
        'id, item_id, reason, details, status, admin_notes, created_at, reviewed_at, item:items(id, title, status, type)'
      )
      .order('created_at', { ascending: false })
      .limit(50)

    if (error) {
      if (
        error.code === '42P01' ||
        error.code === 'PGRST205' ||
        error.code === '42501'
      ) {
        res.status(200).json({
          success: true,
          abuseReports: [],
          migrationPending: error.code !== '42501',
          serviceRoleGrantPending: error.code === '42501',
        })
        return
      }
      res.status(500).json({
        success: false,
        message: 'Unable to load abuse reports',
      })
      return
    }

    res.status(200).json({
      success: true,
      abuseReports: data ?? [],
      migrationPending: false,
      serviceRoleGrantPending: false,
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to load abuse reports',
    })
  }
}

export async function reviewAbuseReport(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  const parsedParams = uuidParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({ success: false, message: 'Invalid abuse report ID' })
    return
  }

  const parsedBody = adminAbuseReviewSchema.safeParse(req.body)
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid abuse report review payload',
    })
    return
  }

  try {
    const { data, error } = await supabaseAdmin
      .schema('public')
      .from('abuse_reports')
      .update({
        status: parsedBody.data.status,
        admin_notes: parsedBody.data.admin_notes ?? null,
        reviewed_by: req.user.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', parsedParams.data.id)
      .select('id, status, admin_notes, reviewed_at')
      .maybeSingle()

    if (error) {
      if (error.code === '42501') {
        res.status(503).json({
          success: false,
          message:
            'Server permissions on abuse_reports are pending. Apply migration 202612180006_service_role_least_privilege_grants.sql.',
        })
        return
      }
      if (error.code === '42P01' || error.code === 'PGRST205') {
        res.status(503).json({
          success: false,
          message:
            'Abuse reports table is not installed yet. Apply migrations 0005 and 0006.',
        })
        return
      }
      res.status(500).json({
        success: false,
        message: 'Unable to update abuse report',
      })
      return
    }

    if (!data) {
      res.status(404).json({
        success: false,
        message: 'Abuse report not found',
      })
      return
    }

    await writeAuditLog(
      req.user.id,
      'review_abuse_report',
      'abuse_report',
      parsedParams.data.id,
      {
        status: parsedBody.data.status,
      }
    )

    res.status(200).json({
      success: true,
      abuseReport: data,
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to update abuse report',
    })
  }
}

export async function getAdminActivity(
  _req: Request,
  res: Response
): Promise<void> {
  try {
    const [matchesRes, auditRes, webhookRes] = await Promise.all([
      supabaseAdmin
        .schema('public')
        .from('ai_matches')
        .select('id, confidence_score, status, reasoning, created_at')
        .order('created_at', { ascending: false })
        .limit(20),
      supabaseAdmin
        .schema('public')
        .from('admin_audit_logs')
        .select('id, action, target_type, target_id, details, created_at')
        .order('created_at', { ascending: false })
        .limit(20),
      supabaseAdmin
        .schema('public')
        .from('webhook_events')
        .select('event_id, source, event_type, status, attempts, last_error, processed_at')
        .order('processed_at', { ascending: false })
        .limit(20),
    ])

    res.status(200).json({
      success: true,
      recentMatches: matchesRes.data ?? [],
      auditLogs: auditRes.error ? [] : (auditRes.data ?? []),
      webhookEvents: webhookRes.error ? [] : (webhookRes.data ?? []),
      serviceRoleGrantPending: Boolean(
        auditRes.error?.code === '42501' || webhookRes.error?.code === '42501'
      ),
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to load admin activity logs',
    })
  }
}

export async function reconcileAdminMatches(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  try {
    const summary = await reconcileAllOpenMatches()

    await writeAuditLog(
      req.user.id,
      'reconcile_ai_matches',
      'ai_matches',
      'open_reports',
      { ...summary }
    )

    res.status(200).json({
      success: true,
      summary,
    })
  } catch (err) {
    console.error(
      '[Admin] Match reconciliation failed:',
      err instanceof Error ? err.message : 'unknown error'
    )
    res.status(500).json({
      success: false,
      message: 'Unable to reconcile open report matches',
    })
  }
}
