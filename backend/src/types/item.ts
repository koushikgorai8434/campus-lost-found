export type ItemType = 'lost' | 'found'

export type ItemStatus = 'open' | 'matched' | 'claimed' | 'resolved' | 'closed'

export interface ItemRecord {
  id: string
  user_id: string
  type: ItemType
  status: ItemStatus
  title: string
  description: string
  category: string
  location: string
  occurred_at: string | null
  image_path: string | null
  created_at: string
}

export interface PaginationMeta {
  page: number
  limit: number
  total: number
  totalPages: number
}
