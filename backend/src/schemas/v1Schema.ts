import { z } from 'zod'

export const uuidParamSchema = z.object({
  id: z.uuid('Invalid ID format'),
})

export const matchStatusUpdateSchema = z.strictObject({
  status: z.enum(['accepted', 'dismissed']),
})

export const profileUpdateSchema = z.strictObject({
  full_name: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(100, 'Full name must be 100 characters or less'),
})

export const adminModerateItemSchema = z.strictObject({
  action: z.enum(['close', 'reopen']),
  reason: z
    .string()
    .trim()
    .min(3, 'Moderation reason must be at least 3 characters')
    .max(500),
})

export const adminAbuseReviewSchema = z.strictObject({
  status: z.enum(['reviewed', 'dismissed', 'action_taken']),
  admin_notes: z.string().trim().max(500).optional(),
})

export const webhookMatchResultsSchema = z.strictObject({
  item_id: z.uuid('Invalid item_id'),
})

export const webhookNotifySchema = z.strictObject({
  user_id: z.uuid('Invalid user_id'),
  type: z.enum([
    'potential_match',
    'claim_submitted',
    'claim_approved',
    'claim_rejected',
    'recovery_confirmed',
    'item_status_changed',
    'moderation_notice',
  ]),
  title: z.string().trim().min(3).max(160),
  message: z.string().trim().min(3).max(1000),
  related_item_id: z.uuid().optional(),
  related_claim_id: z.uuid().optional(),
  event_key: z.string().trim().min(3).max(160).optional(),
})
