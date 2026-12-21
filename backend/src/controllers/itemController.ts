import type { Request, Response } from 'express'
import type { ZodError } from 'zod'
import { createUserSupabaseClient, supabaseAdmin } from '../config/supabase.js'
import {
  abuseReportSchema,
  createItemSchema,
  itemIdParamSchema,
  listItemsQuerySchema,
  updateItemSchema,
} from '../schemas/itemSchema.js'
import {
  expireMatchesForItem,
  runMatchingForItem,
  type MatchableItem,
} from '../services/matchingService.js'
import { createNotificationSafe } from '../services/notificationService.js'
import { emitAutomationEvent } from '../services/webhookService.js'
import type { ItemRecord } from '../types/item.js'

const ITEM_SELECT_COLUMNS =
  'id, user_id, type, status, title, description, category, location, occurred_at, image_path, created_at'

interface RawItemRow {
  id: string
  user_id: string
  type: 'lost' | 'found'
  status: ItemRecord['status']
  title: string
  description: string
  category: string
  location: string
  occurred_at: string | null
  image_path: string | null
  created_at: string
}

function toSafeItem(row: RawItemRow, currentUserId: string): ItemRecord {
  return {
    id: row.id,
    is_owner: row.user_id === currentUserId,
    type: row.type,
    status: row.status,
    title: row.title,
    description: row.description,
    category: row.category,
    location: row.location,
    occurred_at: row.occurred_at,
    image_path: row.image_path,
    created_at: row.created_at,
  }
}

function formatZodErrors(error: ZodError) {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : 'body',
    message: issue.message,
  }))
}

function isOwnedImagePath(imagePath: string, userId: string): boolean {
  const normalizedPath = imagePath.trim().toLowerCase()
  const expectedPrefix = `${userId.toLowerCase()}/`
  if (!normalizedPath.startsWith(expectedPrefix)) {
    return false
  }
  const rest = normalizedPath.slice(expectedPrefix.length)
  return rest.length > 0 && !rest.includes('/') && !rest.includes('..')
}

function getRequestClient(req: Request, res: Response) {
  if (!req.user || !req.accessToken) {
    res.status(401).json({
      success: false,
      message: 'Authentication required',
    })
    return null
  }

  return {
    user: req.user,
    supabase: createUserSupabaseClient(req.accessToken),
  }
}

export async function listItems(req: Request, res: Response): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedQuery = listItemsQuerySchema.safeParse(req.query)
  if (!parsedQuery.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid query parameters',
      errors: formatZodErrors(parsedQuery.error),
    })
    return
  }

  const { type, category, status, search, sort, page, limit } = parsedQuery.data
  const from = (page - 1) * limit
  const to = from + limit - 1

  try {
    let query = authContext.supabase
      .schema('public')
      .from('items')
      .select(ITEM_SELECT_COLUMNS, { count: 'exact' })
      .order('created_at', { ascending: sort === 'oldest' })
      .range(from, to)

    if (status !== 'all') {
      query = query.eq('status', status)
    }

    if (type) {
      query = query.eq('type', type)
    }

    if (category) {
      query = query.eq('category', category)
    }

    if (search) {
      const escaped = search.replace(/[%_,()]/g, ' ').trim()
      if (escaped) {
        query = query.or(
          `title.ilike.%${escaped}%,description.ilike.%${escaped}%,location.ilike.%${escaped}%,category.ilike.%${escaped}%`
        )
      }
    }

    const { data, count, error } = await query

    if (error) {
      console.error('Failed to list items.')
      res.status(500).json({
        success: false,
        message: 'Unable to retrieve items',
      })
      return
    }

    const total = count ?? 0
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit)
    const items = ((data ?? []) as RawItemRow[]).map((row) =>
      toSafeItem(row, authContext.user.id)
    )

    res.status(200).json({
      success: true,
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    })
  } catch {
    console.error('Unexpected error while listing items.')
    res.status(500).json({
      success: false,
      message: 'Unable to retrieve items',
    })
  }
}

export async function listMyItems(req: Request, res: Response): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  try {
    const { data, error } = await authContext.supabase
      .schema('public')
      .from('items')
      .select(ITEM_SELECT_COLUMNS)
      .eq('user_id', authContext.user.id)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Failed to list user reports.')
      res.status(500).json({
        success: false,
        message: 'Unable to retrieve your reports',
      })
      return
    }

    const items = ((data ?? []) as RawItemRow[]).map((row) =>
      toSafeItem(row, authContext.user.id)
    )

    res.status(200).json({
      success: true,
      items,
    })
  } catch {
    console.error('Unexpected error while listing user reports.')
    res.status(500).json({
      success: false,
      message: 'Unable to retrieve your reports',
    })
  }
}

export async function getItemById(req: Request, res: Response): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = itemIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid item ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  try {
    const { data, error } = await authContext.supabase
      .schema('public')
      .from('items')
      .select(ITEM_SELECT_COLUMNS)
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    if (error) {
      console.error('Failed to fetch item by ID.')
      res.status(500).json({
        success: false,
        message: 'Unable to retrieve item',
      })
      return
    }

    if (!data) {
      res.status(404).json({
        success: false,
        message: 'Item not found',
      })
      return
    }

    res.status(200).json({
      success: true,
      item: toSafeItem(data as RawItemRow, authContext.user.id),
    })
  } catch {
    console.error('Unexpected error while fetching item by ID.')
    res.status(500).json({
      success: false,
      message: 'Unable to retrieve item',
    })
  }
}

export async function createItem(req: Request, res: Response): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedBody = createItemSchema.safeParse(req.body)
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: formatZodErrors(parsedBody.error),
    })
    return
  }

  if (
    parsedBody.data.image_path &&
    !isOwnedImagePath(parsedBody.data.image_path, authContext.user.id)
  ) {
    res.status(403).json({
      success: false,
      message: 'Image path must belong to the authenticated user',
    })
    return
  }

  const insertPayload: {
    user_id: string
    type: 'lost' | 'found'
    title: string
    description: string
    category: string
    location: string
    occurred_at?: string
    image_path?: string | null
  } = {
    user_id: authContext.user.id,
    type: parsedBody.data.type,
    title: parsedBody.data.title,
    description: parsedBody.data.description,
    category: parsedBody.data.category,
    location: parsedBody.data.location,
  }

  if (parsedBody.data.occurred_at !== undefined) {
    insertPayload.occurred_at = parsedBody.data.occurred_at
  }

  if (parsedBody.data.image_path !== undefined) {
    insertPayload.image_path = parsedBody.data.image_path
  }

  try {
    const { data, error } = await authContext.supabase
      .schema('public')
      .from('items')
      .insert(insertPayload)
      .select(ITEM_SELECT_COLUMNS)
      .single()

    if (error || !data) {
      console.error('Failed to create item.')
      res.status(500).json({
        success: false,
        message: 'Unable to create item',
      })
      return
    }

    const row = data as RawItemRow

    // Trigger AI/fallback matching and optional n8n webhook asynchronously
    void runMatchingForItem(row as MatchableItem).catch((err) => {
      console.error(
        '[AI Matching] Async matching failed on create:',
        err instanceof Error ? err.message : 'unknown error'
      )
    })
    void emitAutomationEvent('item.created', {
      item_id: row.id,
      type: row.type,
      title: row.title,
      category: row.category,
      location: row.location,
      status: row.status,
      created_at: row.created_at,
    }).catch(() => {})

    res.status(201).json({
      success: true,
      item: toSafeItem(row, authContext.user.id),
    })
  } catch {
    console.error('Unexpected error while creating item.')
    res.status(500).json({
      success: false,
      message: 'Unable to create item',
    })
  }
}

export async function updateItem(req: Request, res: Response): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = itemIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid item ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  const parsedBody = updateItemSchema.safeParse(req.body)
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: formatZodErrors(parsedBody.error),
    })
    return
  }

  if (
    parsedBody.data.image_path &&
    !isOwnedImagePath(parsedBody.data.image_path, authContext.user.id)
  ) {
    res.status(403).json({
      success: false,
      message: 'Image path must belong to the authenticated user',
    })
    return
  }

  const updatePayload: {
    title?: string
    description?: string
    category?: string
    location?: string
    occurred_at?: string | null
    image_path?: string | null
  } = {}

  if (parsedBody.data.title !== undefined) {
    updatePayload.title = parsedBody.data.title
  }
  if (parsedBody.data.description !== undefined) {
    updatePayload.description = parsedBody.data.description
  }
  if (parsedBody.data.category !== undefined) {
    updatePayload.category = parsedBody.data.category
  }
  if (parsedBody.data.location !== undefined) {
    updatePayload.location = parsedBody.data.location
  }
  if (parsedBody.data.occurred_at !== undefined) {
    updatePayload.occurred_at = parsedBody.data.occurred_at
  }
  if (parsedBody.data.image_path !== undefined) {
    updatePayload.image_path = parsedBody.data.image_path
  }

  try {
    const { data: existingItem, error: fetchError } = await authContext.supabase
      .schema('public')
      .from('items')
      .select('id, user_id, status')
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    if (fetchError) {
      console.error('Failed to verify item before update.')
      res.status(500).json({
        success: false,
        message: 'Unable to update item',
      })
      return
    }

    if (!existingItem || existingItem.user_id !== authContext.user.id) {
      res.status(404).json({
        success: false,
        message: 'Item not found',
      })
      return
    }

    if (existingItem.status !== 'open') {
      res.status(409).json({
        success: false,
        message: `Cannot modify an item with status "${existingItem.status}". Only open items can be updated.`,
      })
      return
    }

    const { data, error } = await authContext.supabase
      .schema('public')
      .from('items')
      .update(updatePayload)
      .eq('id', parsedParams.data.id)
      .eq('status', 'open')
      .select(ITEM_SELECT_COLUMNS)
      .maybeSingle()

    if (error) {
      console.error('Failed to update item.')
      res.status(500).json({
        success: false,
        message: 'Unable to update item',
      })
      return
    }

    if (!data) {
      const { data: latestItem } = await authContext.supabase
        .schema('public')
        .from('items')
        .select('id, user_id, status')
        .eq('id', parsedParams.data.id)
        .maybeSingle()

      if (
        latestItem &&
        latestItem.user_id === authContext.user.id &&
        latestItem.status !== 'open'
      ) {
        res.status(409).json({
          success: false,
          message: `Cannot modify an item with status "${latestItem.status}". Only open items can be updated.`,
        })
        return
      }

      res.status(404).json({
        success: false,
        message: 'Item not found',
      })
      return
    }

    const row = data as RawItemRow
    void runMatchingForItem(row as MatchableItem).catch((err) => {
      console.error(
        '[AI Matching] Async matching failed on update:',
        err instanceof Error ? err.message : 'unknown error'
      )
    })

    res.status(200).json({
      success: true,
      item: toSafeItem(row, authContext.user.id),
    })
  } catch {
    console.error('Unexpected error while updating item.')
    res.status(500).json({
      success: false,
      message: 'Unable to update item',
    })
  }
}

export async function deleteItem(req: Request, res: Response): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = itemIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid item ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  try {
    const { data: existingItem, error: fetchError } = await authContext.supabase
      .schema('public')
      .from('items')
      .select('id, user_id, status')
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    if (fetchError) {
      console.error('Failed to verify item before deletion.')
      res.status(500).json({
        success: false,
        message: 'Unable to delete item',
      })
      return
    }

    if (!existingItem || existingItem.user_id !== authContext.user.id) {
      res.status(404).json({
        success: false,
        message: 'Item not found',
      })
      return
    }

    if (existingItem.status !== 'open') {
      res.status(409).json({
        success: false,
        message: `Cannot delete an item with status "${existingItem.status}". Only open items can be deleted.`,
      })
      return
    }

    const { data, error } = await authContext.supabase
      .schema('public')
      .from('items')
      .delete()
      .eq('id', parsedParams.data.id)
      .eq('status', 'open')
      .select('id')
      .maybeSingle()

    if (error) {
      console.error('Failed to delete item.')
      res.status(500).json({
        success: false,
        message: 'Unable to delete item',
      })
      return
    }

    if (!data) {
      const { data: latestItem } = await authContext.supabase
        .schema('public')
        .from('items')
        .select('id, user_id, status')
        .eq('id', parsedParams.data.id)
        .maybeSingle()

      if (
        latestItem &&
        latestItem.user_id === authContext.user.id &&
        latestItem.status !== 'open'
      ) {
        res.status(409).json({
          success: false,
          message: `Cannot delete an item with status "${latestItem.status}". Only open items can be deleted.`,
        })
        return
      }

      res.status(404).json({
        success: false,
        message: 'Item not found',
      })
      return
    }

    res.status(200).json({
      success: true,
      message: 'Item deleted successfully',
      item: {
        id: data.id,
      },
    })
  } catch {
    console.error('Unexpected error while deleting item.')
    res.status(500).json({
      success: false,
      message: 'Unable to delete item',
    })
  }
}

export async function confirmItemRecovery(
  req: Request,
  res: Response
): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = itemIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid item ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  try {
    const { data, error } = await authContext.supabase
      .schema('public')
      .rpc('confirm_item_recovery', {
        p_item_id: parsedParams.data.id,
      })

    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        res.status(503).json({
          success: false,
          message:
            'Recovery confirmation RPC is not installed yet. Apply migration 202612180002_item_recovery_and_lifecycle.sql.',
        })
        return
      }
      console.error('Failed to confirm item recovery.')
      res.status(500).json({
        success: false,
        message: 'Unable to confirm item recovery',
      })
      return
    }

    const result = data as {
      success?: boolean
      code?: string
      item_id?: string
      item_status?: string
    } | null

    if (!result?.success) {
      const code = result?.code ?? 'recovery_failed'
      const map: Record<string, { status: number; message: string }> = {
        item_not_found: { status: 404, message: 'Item not found' },
        item_not_claimed: {
          status: 409,
          message: 'Only claimed items can be marked as resolved',
        },
        not_recovery_participant: {
          status: 403,
          message:
            'Only the item owner or approved claimant can confirm recovery',
        },
      }
      const mapped = map[code] ?? {
        status: 400,
        message: 'Unable to confirm recovery',
      }
      res.status(mapped.status).json({
        success: false,
        code,
        message: mapped.message,
      })
      return
    }

    await expireMatchesForItem(parsedParams.data.id)

    const { data: itemInfo } = await supabaseAdmin
      .schema('public')
      .from('items')
      .select('id, user_id, title')
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    const { data: approvedClaim } = await supabaseAdmin
      .schema('public')
      .from('claims')
      .select('id, claimant_id')
      .eq('item_id', parsedParams.data.id)
      .eq('status', 'approved')
      .maybeSingle()

    if (itemInfo) {
      await createNotificationSafe({
        userId: itemInfo.user_id,
        type: 'recovery_confirmed',
        title: `Recovery confirmed for "${itemInfo.title}"`,
        message: 'The item recovery has been confirmed and marked as resolved.',
        relatedItemId: itemInfo.id,
        eventKey: `recovery:${itemInfo.id}:owner`,
        sendEmail: true,
      })
    }

    if (approvedClaim && itemInfo) {
      await createNotificationSafe({
        userId: approvedClaim.claimant_id,
        type: 'recovery_confirmed',
        title: `Recovery confirmed for "${itemInfo.title}"`,
        message: 'Your item recovery has been confirmed and marked as resolved.',
        relatedItemId: itemInfo.id,
        relatedClaimId: approvedClaim.id,
        eventKey: `recovery:${itemInfo.id}:claimant`,
        sendEmail: true,
      })
    }

    void emitAutomationEvent('item.recovery_confirmed', {
      item_id: parsedParams.data.id,
      item_status: 'resolved',
    }).catch(() => {})

    res.status(200).json({
      success: true,
      recovery: result,
    })
  } catch {
    console.error('Unexpected error during recovery confirmation.')
    res.status(500).json({
      success: false,
      message: 'Unable to confirm item recovery',
    })
  }
}

export async function closeOpenItem(
  req: Request,
  res: Response
): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = itemIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid item ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  try {
    const { data, error } = await authContext.supabase
      .schema('public')
      .rpc('close_open_item', {
        p_item_id: parsedParams.data.id,
      })

    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') {
        res.status(503).json({
          success: false,
          message:
            'Close-item RPC is not installed yet. Apply migration 202612180002_item_recovery_and_lifecycle.sql.',
        })
        return
      }
      console.error('Failed to close item.')
      res.status(500).json({
        success: false,
        message: 'Unable to close item',
      })
      return
    }

    const result = data as {
      success?: boolean
      code?: string
      item_id?: string
      item_status?: string
    } | null

    if (!result?.success) {
      const code = result?.code ?? 'close_failed'
      const map: Record<string, { status: number; message: string }> = {
        item_not_found: { status: 404, message: 'Item not found' },
        not_item_owner: {
          status: 403,
          message: 'Only the item owner can close this report',
        },
        item_not_open: {
          status: 409,
          message: 'Only open items can be closed',
        },
      }
      const mapped = map[code] ?? {
        status: 400,
        message: 'Unable to close item',
      }
      res.status(mapped.status).json({
        success: false,
        code,
        message: mapped.message,
      })
      return
    }

    await expireMatchesForItem(parsedParams.data.id)

    res.status(200).json({
      success: true,
      result,
    })
  } catch {
    console.error('Unexpected error while closing item.')
    res.status(500).json({
      success: false,
      message: 'Unable to close item',
    })
  }
}

export async function recomputeItemMatches(
  req: Request,
  res: Response
): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = itemIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid item ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  try {
    const { data: item, error } = await authContext.supabase
      .schema('public')
      .from('items')
      .select(ITEM_SELECT_COLUMNS)
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    if (error) {
      res.status(500).json({
        success: false,
        message: 'Unable to check item for matching',
      })
      return
    }

    if (!item || item.user_id !== authContext.user.id) {
      res.status(404).json({
        success: false,
        message: 'Item not found',
      })
      return
    }

    if (item.status !== 'open') {
      res.status(409).json({
        success: false,
        message: 'Matches can only be computed for open items',
      })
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
      message: 'Unable to recompute matches',
    })
  }
}

export async function reportItemAbuse(
  req: Request,
  res: Response
): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = itemIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid item ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  const parsedBody = abuseReportSchema.safeParse(req.body)
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: formatZodErrors(parsedBody.error),
    })
    return
  }

  try {
    const { data: itemExists } = await authContext.supabase
      .schema('public')
      .from('items')
      .select('id')
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    if (!itemExists) {
      res.status(404).json({
        success: false,
        message: 'Item not found',
      })
      return
    }

    const { data, error } = await authContext.supabase
      .schema('public')
      .from('abuse_reports')
      .insert({
        reporter_id: authContext.user.id,
        item_id: parsedParams.data.id,
        reason: parsedBody.data.reason,
        details: parsedBody.data.details ?? null,
      })
      .select('id, item_id, reason, status, created_at')
      .single()

    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        res.status(503).json({
          success: false,
          message:
            'Abuse reporting table is not installed yet. Apply migration 202612180005_admin_moderation_and_audit_logs.sql.',
        })
        return
      }
      res.status(500).json({
        success: false,
        message: 'Unable to submit abuse report',
      })
      return
    }

    res.status(201).json({
      success: true,
      report: data,
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to submit abuse report',
    })
  }
}
