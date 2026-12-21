import type { Request, Response } from 'express'
import { supabaseAdmin } from '../config/supabase.js'
import { matchStatusUpdateSchema, uuidParamSchema } from '../schemas/v1Schema.js'
import { runMatchingForUser } from '../services/matchingService.js'

interface SafeMatchItem {
  id: string
  type: 'lost' | 'found'
  status: string
  title: string
  category: string
  location: string
  image_path: string | null
  created_at: string
  is_owner: boolean
}

async function fetchUserMatches(userId: string) {
  const { data: myItems, error: myItemsError } = await supabaseAdmin
    .schema('public')
    .from('items')
    .select('id')
    .eq('user_id', userId)

  if (myItemsError) {
    throw new Error('Failed to fetch user items')
  }

  const myItemIds = (myItems ?? []).map((item) => item.id as string)
  if (myItemIds.length === 0) {
    return []
  }

  const idFilter = myItemIds.join(',')
  const { data: matches, error: matchError } = await supabaseAdmin
    .schema('public')
    .from('ai_matches')
    .select(
      'id, lost_item_id, found_item_id, confidence_score, reasoning, status, created_at'
    )
    .or(`lost_item_id.in.(${idFilter}),found_item_id.in.(${idFilter})`)
    .order('confidence_score', { ascending: false })
    .order('created_at', { ascending: false })

  if (matchError) {
    throw new Error('Failed to fetch AI matches')
  }

  const relatedIds = new Set<string>()
  for (const m of matches ?? []) {
    relatedIds.add(m.lost_item_id as string)
    relatedIds.add(m.found_item_id as string)
  }

  const itemMap = new Map<string, SafeMatchItem>()
  if (relatedIds.size > 0) {
    const { data: itemsData, error: itemsError } = await supabaseAdmin
      .schema('public')
      .from('items')
      .select(
        'id, user_id, type, status, title, category, location, image_path, created_at'
      )
      .in('id', [...relatedIds])

    if (itemsError) {
      throw new Error('Failed to load match item summaries')
    }

    for (const row of itemsData ?? []) {
      itemMap.set(row.id as string, {
        id: row.id as string,
        type: row.type as 'lost' | 'found',
        status: row.status as string,
        title: row.title as string,
        category: row.category as string,
        location: row.location as string,
        image_path: (row.image_path as string | null) ?? null,
        created_at: row.created_at as string,
        is_owner: row.user_id === userId,
      })
    }
  }

  return (matches ?? []).map((m) => ({
    id: m.id,
    confidence_score: Number(m.confidence_score),
    reasoning: m.reasoning,
    status: m.status,
    created_at: m.created_at,
    lost_item: itemMap.get(m.lost_item_id as string) ?? null,
    found_item: itemMap.get(m.found_item_id as string) ?? null,
  }))
}

export async function getMyMatches(req: Request, res: Response): Promise<void> {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  try {
    const enriched = await fetchUserMatches(req.user.id)
    res.status(200).json({
      success: true,
      matches: enriched,
    })
  } catch (err) {
    console.error(
      '[AI Matching] Failed to load matches:',
      err instanceof Error ? err.message : 'unknown error'
    )
    res.status(500).json({
      success: false,
      message: 'Unable to load potential matches',
    })
  }
}

export async function refreshMyMatches(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  try {
    const summary = await runMatchingForUser(req.user.id)
    const enriched = await fetchUserMatches(req.user.id)

    res.status(200).json({
      success: true,
      summary,
      matches: enriched,
    })
  } catch (err) {
    console.error(
      '[AI Matching] Match refresh failed:',
      err instanceof Error ? err.message : 'unknown error'
    )
    res.status(500).json({
      success: false,
      message: 'Unable to refresh potential matches right now',
    })
  }
}

export async function updateMatchStatus(
  req: Request,
  res: Response
): Promise<void> {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' })
    return
  }

  const parsedParams = uuidParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({ success: false, message: 'Invalid match ID' })
    return
  }

  const parsedBody = matchStatusUpdateSchema.safeParse(req.body)
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      message: 'Status must be accepted or dismissed',
    })
    return
  }

  try {
    const { data: matchRow, error: fetchError } = await supabaseAdmin
      .schema('public')
      .from('ai_matches')
      .select('id, lost_item_id, found_item_id, status')
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    if (fetchError || !matchRow) {
      res.status(404).json({ success: false, message: 'Match not found' })
      return
    }

    const { data: participantItems } = await supabaseAdmin
      .schema('public')
      .from('items')
      .select('id, user_id')
      .in('id', [matchRow.lost_item_id, matchRow.found_item_id])

    const isParticipant = (participantItems ?? []).some(
      (item) => item.user_id === req.user?.id
    )

    if (!isParticipant) {
      res.status(403).json({
        success: false,
        message: 'Only participants of this match can update its status',
      })
      return
    }

    const { data: updated, error: updateError } = await supabaseAdmin
      .schema('public')
      .from('ai_matches')
      .update({ status: parsedBody.data.status })
      .eq('id', parsedParams.data.id)
      .select('id, status, confidence_score, reasoning')
      .single()

    if (updateError || !updated) {
      res.status(500).json({
        success: false,
        message: 'Unable to update match status',
      })
      return
    }

    res.status(200).json({
      success: true,
      match: updated,
    })
  } catch {
    res.status(500).json({
      success: false,
      message: 'Unable to update match status',
    })
  }
}
