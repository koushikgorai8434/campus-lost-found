import { z } from 'zod'

export const ITEM_TYPES = ['lost', 'found'] as const
export const ITEM_STATUSES = [
  'open',
  'matched',
  'claimed',
  'resolved',
  'closed',
] as const
export const LIST_STATUS_FILTERS = [...ITEM_STATUSES, 'all'] as const
export const SORT_OPTIONS = ['newest', 'oldest'] as const

export const DEFAULT_PAGE = 1
export const DEFAULT_PAGE_SIZE = 10
export const MAX_PAGE_SIZE = 50

const IMAGE_PATH_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$/i

const occurredAtSchema = z
  .string()
  .trim()
  .min(1, 'occurred_at cannot be empty')
  .refine(
    (value) => !Number.isNaN(Date.parse(value)),
    'occurred_at must be a valid date or ISO timestamp'
  )

const imagePathSchema = z
  .string()
  .trim()
  .regex(
    IMAGE_PATH_REGEX,
    'image_path must be a valid storage path inside the user folder'
  )

export const itemIdParamSchema = z.object({
  id: z.uuid('Invalid item ID format'),
})

export const listItemsQuerySchema = z.object({
  type: z.enum(ITEM_TYPES).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  status: z.enum(LIST_STATUS_FILTERS).default('open'),
  search: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(SORT_OPTIONS).default('newest'),
  page: z.coerce.number().int().min(1).default(DEFAULT_PAGE),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE),
})

export const createItemSchema = z.strictObject({
  type: z.enum(ITEM_TYPES),
  title: z
    .string()
    .trim()
    .min(3, 'Title must be at least 3 characters')
    .max(120, 'Title must be 120 characters or less'),
  description: z
    .string()
    .trim()
    .min(10, 'Description must be at least 10 characters')
    .max(2000, 'Description must be 2000 characters or less'),
  category: z
    .string()
    .trim()
    .min(2, 'Category must be at least 2 characters')
    .max(60, 'Category must be 60 characters or less'),
  location: z
    .string()
    .trim()
    .min(2, 'Location must be at least 2 characters')
    .max(120, 'Location must be 120 characters or less'),
  occurred_at: occurredAtSchema.optional(),
  image_path: imagePathSchema.nullable().optional(),
})

export const updateItemSchema = z
  .strictObject({
    title: z
      .string()
      .trim()
      .min(3, 'Title must be at least 3 characters')
      .max(120, 'Title must be 120 characters or less')
      .optional(),
    description: z
      .string()
      .trim()
      .min(10, 'Description must be at least 10 characters')
      .max(2000, 'Description must be 2000 characters or less')
      .optional(),
    category: z
      .string()
      .trim()
      .min(2, 'Category must be at least 2 characters')
      .max(60, 'Category must be 60 characters or less')
      .optional(),
    location: z
      .string()
      .trim()
      .min(2, 'Location must be at least 2 characters')
      .max(120, 'Location must be 120 characters or less')
      .optional(),
    occurred_at: occurredAtSchema.nullable().optional(),
    image_path: imagePathSchema.nullable().optional(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    'At least one updatable field is required'
  )

export const abuseReportSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(3, 'Reason must be at least 3 characters')
    .max(200, 'Reason must be 200 characters or less'),
  details: z
    .string()
    .trim()
    .max(1000, 'Details must be 1000 characters or less')
    .optional(),
})

export type CreateItemInput = z.infer<typeof createItemSchema>
export type UpdateItemInput = z.infer<typeof updateItemSchema>
