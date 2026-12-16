import type { Request, Response } from 'express'
import type { ZodError } from 'zod'
import { createUserSupabaseClient } from '../config/supabase.js'
import {
  createItemSchema,
  itemIdParamSchema,
  listItemsQuerySchema,
  updateItemSchema,
} from '../schemas/itemSchema.js'
import type { ItemRecord } from '../types/item.js'

const ITEM_SELECT_COLUMNS =
  'id, user_id, type, status, title, description, category, location, occurred_at, image_path, created_at'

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

  const { type, category, status, page, limit } = parsedQuery.data
  const from = (page - 1) * limit
  const to = from + limit - 1

  try {
    let query = authContext.supabase
      .schema('public')
      .from('items')
      .select(ITEM_SELECT_COLUMNS, { count: 'exact' })
      .eq('status', status)
      .order('created_at', { ascending: false })
      .range(from, to)

    if (type) {
      query = query.eq('type', type)
    }

    if (category) {
      query = query.eq('category', category)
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

    res.status(200).json({
      success: true,
      items: (data ?? []) as ItemRecord[],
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
      if (error.code === '22P02') {
        res.status(404).json({
          success: false,
          message: 'Item not found',
        })
        return
      }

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
      item: data as ItemRecord,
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

    res.status(201).json({
      success: true,
      item: data as ItemRecord,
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
    const { data, error } = await authContext.supabase
      .schema('public')
      .from('items')
      .update(updatePayload)
      .eq('id', parsedParams.data.id)
      .select(ITEM_SELECT_COLUMNS)
      .maybeSingle()

    if (error) {
      if (error.code === '22P02') {
        res.status(404).json({
          success: false,
          message: 'Item not found',
        })
        return
      }

      console.error('Failed to update item.')
      res.status(500).json({
        success: false,
        message: 'Unable to update item',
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
      item: data as ItemRecord,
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
    const { data, error } = await authContext.supabase
      .schema('public')
      .from('items')
      .delete()
      .eq('id', parsedParams.data.id)
      .select('id')
      .maybeSingle()

    if (error) {
      if (error.code === '22P02') {
        res.status(404).json({
          success: false,
          message: 'Item not found',
        })
        return
      }

      console.error('Failed to delete item.')
      res.status(500).json({
        success: false,
        message: 'Unable to delete item',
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
