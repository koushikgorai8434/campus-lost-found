export type ItemType = 'lost' | 'found'

export type ItemStatus = 'open' | 'matched' | 'claimed' | 'resolved' | 'closed'

export interface ItemRecord {
  id: string
  user_id?: string
  is_owner?: boolean
  type: ItemType
  status: ItemStatus
  title: string
  description: string
  category: string
  location: string
  occurred_at: string | null
  image_path: string | null
  created_at: string
  resolved_at?: string | null
  closed_at?: string | null
}

export interface PaginationMeta {
  page: number
  limit: number
  total: number
  totalPages: number
}
