import { supabase } from './supabase'

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  'http://localhost:5000'

export class ApiError extends Error {
  constructor(message, status = 500, errors = []) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.errors = errors
  }
}

async function getAccessToken() {
  const { data, error } = await supabase.auth.getSession()
  if (error || !data.session?.access_token) {
    throw new ApiError('Please sign in to access campus item reports.', 401)
  }
  return data.session.access_token
}

async function apiRequest(path, options = {}) {
  const token = await getAccessToken()
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers,
  }

  let response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    })
  } catch {
    throw new ApiError(
      'Unable to reach the backend server. Please make sure the API is running.',
      0
    )
  }

  const rawText = await response.text()
  let payload = null

  if (rawText) {
    try {
      payload = JSON.parse(rawText)
    } catch {
      payload = null
    }
  }

  if (!response.ok || (payload && payload.success === false)) {
    const firstFieldError =
      Array.isArray(payload?.errors) && payload.errors.length > 0
        ? payload.errors[0].message
        : null
    const message =
      firstFieldError ||
      payload?.message ||
      `Request failed with status ${response.status}`

    throw new ApiError(message, response.status, payload?.errors ?? [])
  }

  return payload
}

export async function getAuthenticatedUser() {
  return apiRequest('/api/auth/me')
}

export async function getItems(params = {}) {
  const searchParams = new URLSearchParams()

  if (params.type) searchParams.set('type', params.type)
  if (params.category) searchParams.set('category', params.category)
  if (params.status) searchParams.set('status', params.status)
  if (params.page) searchParams.set('page', String(params.page))
  if (params.limit) searchParams.set('limit', String(params.limit))

  const queryString = searchParams.toString()
  const path = queryString ? `/api/items?${queryString}` : '/api/items'

  return apiRequest(path)
}

export async function getItemById(id) {
  const payload = await apiRequest(`/api/items/${encodeURIComponent(id)}`)
  return payload.item
}

export async function createItem(data) {
  const payload = await apiRequest('/api/items', {
    method: 'POST',
    body: JSON.stringify(data),
  })
  return payload.item
}

export async function updateItem(id, data) {
  const payload = await apiRequest(`/api/items/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
  return payload.item
}

export async function deleteItem(id) {
  return apiRequest(`/api/items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}
