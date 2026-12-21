import type { Request, Response } from 'express'
import type { ZodError } from 'zod'
import { createUserSupabaseClient, supabaseAdmin } from '../config/supabase.js'
import {
  claimIdParamSchema,
  claimItemIdParamSchema,
  reviewClaimSchema,
  submitClaimSchema,
} from '../schemas/claimSchema.js'
import { expireMatchesForItem } from '../services/matchingService.js'
import { createNotificationSafe } from '../services/notificationService.js'
import { emitAutomationEvent } from '../services/webhookService.js'

interface SubmitClaimRpcResult {
  success: boolean
  code?: string
  claim_id?: string
  item_id?: string
  status?: string
}

interface ReviewClaimRpcResult {
  success: boolean
  code?: string
  claim_id?: string
  item_id?: string
  claim_status?: string
  item_status?: string
  competing_claims_rejected?: number
}

const SUBMIT_ERROR_MAP: Record<string, { status: number; message: string }> = {
  item_not_found: { status: 404, message: 'Item not found' },
  only_found_items_can_be_claimed: {
    status: 400,
    message: 'Only found items can receive claims',
  },
  cannot_claim_own_item: {
    status: 400,
    message: 'You cannot submit a claim for your own item',
  },
  invalid_input: {
    status: 400,
    message: 'Proof message must be between 10 and 1000 characters',
  },
  duplicate_pending_claim: {
    status: 409,
    message: 'You already have a pending claim on this item',
  },
  item_not_open: {
    status: 409,
    message: 'This item is no longer open for claims',
  },
}

const REVIEW_ERROR_MAP: Record<string, { status: number; message: string }> = {
  claim_not_found: { status: 404, message: 'Claim not found' },
  not_item_owner: {
    status: 403,
    message: 'Only the item owner can review claims',
  },
  invalid_decision: {
    status: 400,
    message: 'Decision must be approved or rejected',
  },
  item_not_open: {
    status: 409,
    message: 'This item is no longer open for claim review',
  },
  claim_not_pending: {
    status: 409,
    message: 'This claim has already been reviewed',
  },
}

function formatZodErrors(error: ZodError) {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : 'body',
    message: issue.message,
  }))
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

export async function submitItemClaim(
  req: Request,
  res: Response
): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = claimItemIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid item ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  const parsedBody = submitClaimSchema.safeParse(req.body)
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: formatZodErrors(parsedBody.error),
    })
    return
  }

  try {
    const { data, error } = await authContext.supabase
      .schema('public')
      .rpc('submit_item_claim', {
        p_item_id: parsedParams.data.id,
        p_proof_message: parsedBody.data.proof_message,
      })

    if (error || !data) {
      console.error('Failed to execute submit_item_claim.')
      res.status(500).json({
        success: false,
        message: 'Unable to submit claim',
      })
      return
    }

    const result = data as SubmitClaimRpcResult

    if (!result.success) {
      const mapped = (result.code && SUBMIT_ERROR_MAP[result.code]) || {
        status: 400,
        message: 'Unable to submit claim',
      }
      res.status(mapped.status).json({
        success: false,
        code: result.code ?? 'claim_rejected',
        message: mapped.message,
      })
      return
    }

    const { data: itemOwnerInfo } = await supabaseAdmin
      .schema('public')
      .from('items')
      .select('id, user_id, title')
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    if (itemOwnerInfo) {
      void createNotificationSafe({
        userId: itemOwnerInfo.user_id,
        type: 'claim_submitted',
        title: `New claim submitted for "${itemOwnerInfo.title}"`,
        message:
          'A student submitted an ownership claim on your found report. Open Item Details to review their proof.',
        relatedItemId: itemOwnerInfo.id,
        relatedClaimId: result.claim_id ?? null,
        eventKey: `claim_submitted:${result.claim_id}`,
        sendEmail: true,
      }).catch(() => {})
    }

    void emitAutomationEvent('claim.submitted', {
      claim_id: result.claim_id,
      item_id: result.item_id,
      status: result.status,
    }).catch(() => {})

    res.status(201).json({
      success: true,
      claim: {
        id: result.claim_id,
        item_id: result.item_id,
        status: result.status,
      },
    })
  } catch {
    console.error('Unexpected error while submitting claim.')
    res.status(500).json({
      success: false,
      message: 'Unable to submit claim',
    })
  }
}

export async function getMyClaims(req: Request, res: Response): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  try {
    const { data, error } = await authContext.supabase
      .schema('public')
      .from('claims')
      .select(
        'id, item_id, proof_message, status, created_at, item:items(id, type, title, status, category, location, image_path, created_at)'
      )
      .eq('claimant_id', authContext.user.id)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Failed to fetch user claims.')
      res.status(500).json({
        success: false,
        message: 'Unable to load your claims',
      })
      return
    }

    res.status(200).json({
      success: true,
      claims: data ?? [],
    })
  } catch {
    console.error('Unexpected error while loading user claims.')
    res.status(500).json({
      success: false,
      message: 'Unable to load your claims',
    })
  }
}

export async function getItemClaims(
  req: Request,
  res: Response
): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = claimItemIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid item ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  try {
    const { data: item, error: itemError } = await authContext.supabase
      .schema('public')
      .from('items')
      .select('id, user_id, type')
      .eq('id', parsedParams.data.id)
      .maybeSingle()

    if (itemError) {
      console.error('Failed to verify item ownership for claims.')
      res.status(500).json({
        success: false,
        message: 'Unable to load item claims',
      })
      return
    }

    if (!item) {
      res.status(404).json({
        success: false,
        message: 'Item not found',
      })
      return
    }

    if (item.user_id !== authContext.user.id) {
      res.status(403).json({
        success: false,
        message: 'Only the item owner can view claims for this item',
      })
      return
    }

    const { data: claims, error: claimsError } = await authContext.supabase
      .schema('public')
      .from('claims')
      .select('id, item_id, proof_message, status, created_at')
      .eq('item_id', parsedParams.data.id)
      .order('created_at', { ascending: false })

    if (claimsError) {
      console.error('Failed to fetch claims for item.')
      res.status(500).json({
        success: false,
        message: 'Unable to load item claims',
      })
      return
    }

    res.status(200).json({
      success: true,
      claims: claims ?? [],
    })
  } catch {
    console.error('Unexpected error while fetching item claims.')
    res.status(500).json({
      success: false,
      message: 'Unable to load item claims',
    })
  }
}

export async function reviewClaim(req: Request, res: Response): Promise<void> {
  const authContext = getRequestClient(req, res)
  if (!authContext) return

  const parsedParams = claimIdParamSchema.safeParse(req.params)
  if (!parsedParams.success) {
    res.status(400).json({
      success: false,
      message: 'Invalid claim ID',
      errors: formatZodErrors(parsedParams.error),
    })
    return
  }

  const parsedBody = reviewClaimSchema.safeParse(req.body)
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: formatZodErrors(parsedBody.error),
    })
    return
  }

  try {
    const { data, error } = await authContext.supabase
      .schema('public')
      .rpc('review_item_claim', {
        p_claim_id: parsedParams.data.id,
        p_decision: parsedBody.data.decision,
      })

    if (error || !data) {
      console.error('Failed to execute review_item_claim.')
      res.status(500).json({
        success: false,
        message: 'Unable to review claim',
      })
      return
    }

    const result = data as ReviewClaimRpcResult

    if (!result.success) {
      const mapped = (result.code && REVIEW_ERROR_MAP[result.code]) || {
        status: 400,
        message: 'Unable to review claim',
      }
      res.status(mapped.status).json({
        success: false,
        code: result.code ?? 'review_failed',
        message: mapped.message,
      })
      return
    }

    if (result.item_id) {
      if (result.claim_status === 'approved') {
        void expireMatchesForItem(result.item_id).catch(() => {})
      }

      const { data: reviewedClaim } = await supabaseAdmin
        .schema('public')
        .from('claims')
        .select('id, claimant_id, item:items(id, title)')
        .eq('id', parsedParams.data.id)
        .maybeSingle()

      const itemObj = reviewedClaim?.item as
        | { id: string; title: string }
        | { id: string; title: string }[]
        | null
        | undefined
      const itemTitle = Array.isArray(itemObj)
        ? itemObj[0]?.title
        : itemObj?.title

      if (reviewedClaim?.claimant_id) {
        const approved = result.claim_status === 'approved'
        void createNotificationSafe({
          userId: reviewedClaim.claimant_id,
          type: approved ? 'claim_approved' : 'claim_rejected',
          title: approved
            ? `Claim approved for "${itemTitle || 'Found Item'}"`
            : `Claim update for "${itemTitle || 'Found Item'}"`,
          message: approved
            ? 'Your claim was approved! Coordinate pickup and confirm recovery once the item is returned.'
            : 'Your claim was not approved by the item owner.',
          relatedItemId: result.item_id,
          relatedClaimId: parsedParams.data.id,
          eventKey: `claim_review:${parsedParams.data.id}:${result.claim_status}`,
          sendEmail: true,
        }).catch(() => {})
      }
    }

    void emitAutomationEvent('claim.reviewed', {
      claim_id: result.claim_id,
      item_id: result.item_id,
      claim_status: result.claim_status,
      item_status: result.item_status,
      competing_claims_rejected: result.competing_claims_rejected ?? 0,
    }).catch(() => {})

    res.status(200).json({
      success: true,
      review: {
        claim_id: result.claim_id,
        item_id: result.item_id,
        claim_status: result.claim_status,
        item_status: result.item_status,
        competing_claims_rejected: result.competing_claims_rejected ?? 0,
      },
    })
  } catch {
    console.error('Unexpected error while reviewing claim.')
    res.status(500).json({
      success: false,
      message: 'Unable to review claim',
    })
  }
}
