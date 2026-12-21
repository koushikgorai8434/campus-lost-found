import { z } from 'zod'

export const CLAIM_DECISIONS = ['approved', 'rejected'] as const

export const claimItemIdParamSchema = z.object({
  id: z.uuid('Invalid item ID format'),
})

export const claimIdParamSchema = z.object({
  id: z.uuid('Invalid claim ID format'),
})

export const submitClaimSchema = z.strictObject({
  proof_message: z
    .string()
    .trim()
    .min(10, 'Proof message must be at least 10 characters')
    .max(1000, 'Proof message must be 1000 characters or less'),
})

export const reviewClaimSchema = z.strictObject({
  decision: z.enum(CLAIM_DECISIONS),
})

export type SubmitClaimInput = z.infer<typeof submitClaimSchema>
export type ReviewClaimInput = z.infer<typeof reviewClaimSchema>
