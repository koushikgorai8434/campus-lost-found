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

async function rawRequest(path, options = {}, requiresAuth = true) {
  const headers = { ...options.headers }
  const isFormData =
    typeof FormData !== 'undefined' && options.body instanceof FormData

  if (requiresAuth) {
    const token = await getAccessToken()
    headers.Authorization = `Bearer ${token}`
  }

  if (options.body && !isFormData && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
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

async function apiRequest(path, options = {}) {
  return rawRequest(path, options, true)
}

export async function getAuthConfig() {
  return rawRequest('/api/auth/config', {}, false)
}

export async function getAuthenticatedUser() {
  return apiRequest('/api/auth/me')
}

export async function uploadItemPhoto(file) {
  const formData = new FormData()
  formData.append('photo', file)
  return apiRequest('/api/uploads/item-image', {
    method: 'POST',
    body: formData,
  })
}

export async function getItems(params = {}) {
  const searchParams = new URLSearchParams()

  if (params.type) searchParams.set('type', params.type)
  if (params.category) searchParams.set('category', params.category)
  if (params.status) searchParams.set('status', params.status)
  if (params.search) searchParams.set('search', params.search)
  if (params.sort) searchParams.set('sort', params.sort)
  if (params.page) searchParams.set('page', String(params.page))
  if (params.limit) searchParams.set('limit', String(params.limit))

  const queryString = searchParams.toString()
  const path = queryString ? `/api/items?${queryString}` : '/api/items'

  return apiRequest(path)
}

export async function getMyItems() {
  const payload = await apiRequest('/api/items/mine')
  return payload.items ?? []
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

export async function closeOpenItem(id) {
  return apiRequest(`/api/items/${encodeURIComponent(id)}/close`, {
    method: 'POST',
  })
}

export async function confirmItemRecovery(id) {
  return apiRequest(`/api/items/${encodeURIComponent(id)}/confirm-recovery`, {
    method: 'POST',
  })
}

export async function recomputeItemMatches(id) {
  return apiRequest(`/api/items/${encodeURIComponent(id)}/matches/recompute`, {
    method: 'POST',
  })
}

export async function reportItemAbuse(id, data) {
  return apiRequest(`/api/items/${encodeURIComponent(id)}/abuse`, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export async function submitItemClaim(itemId, proofMessage) {
  const payload = await apiRequest(
    `/api/items/${encodeURIComponent(itemId)}/claims`,
    {
      method: 'POST',
      body: JSON.stringify({ proof_message: proofMessage }),
    }
  )
  return payload.claim
}

export async function getMyClaims() {
  const payload = await apiRequest('/api/claims/mine')
  return payload.claims ?? []
}

export async function getItemClaims(itemId) {
  const payload = await apiRequest(
    `/api/items/${encodeURIComponent(itemId)}/claims`
  )
  return payload.claims ?? []
}

export async function reviewClaim(claimId, decision) {
  const payload = await apiRequest(
    `/api/claims/${encodeURIComponent(claimId)}/review`,
    {
      method: 'PATCH',
      body: JSON.stringify({ decision }),
    }
  )
  return payload.review
}

export async function getMyMatches() {
  return apiRequest('/api/matches/mine')
}

export async function refreshMyMatches() {
  return apiRequest('/api/matches/refresh', {
    method: 'POST',
  })
}

export async function updateMatchStatus(matchId, status) {
  return apiRequest(`/api/matches/${encodeURIComponent(matchId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
}

export async function getNotifications() {
  return apiRequest('/api/notifications')
}

export async function markNotificationRead(notificationId) {
  return apiRequest(
    `/api/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: 'PATCH' }
  )
}

export async function markAllNotificationsRead() {
  return apiRequest('/api/notifications/read-all', { method: 'PATCH' })
}

export async function getProfile() {
  return apiRequest('/api/profile')
}

export async function updateProfile(data) {
  return apiRequest('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
}

export async function getAdminStats() {
  return apiRequest('/api/admin/stats')
}

export async function getAdminReports(params = {}) {
  const searchParams = new URLSearchParams()
  if (params.status) searchParams.set('status', params.status)
  if (params.type) searchParams.set('type', params.type)
  const qs = searchParams.toString()
  return apiRequest(qs ? `/api/admin/reports?${qs}` : '/api/admin/reports')
}

export async function moderateItem(itemId, data) {
  return apiRequest(`/api/admin/items/${encodeURIComponent(itemId)}/moderate`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
}

export async function getAbuseReports() {
  return apiRequest('/api/admin/abuse-reports')
}

export async function reviewAbuseReport(reportId, data) {
  return apiRequest(
    `/api/admin/abuse-reports/${encodeURIComponent(reportId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(data),
    }
  )
}

export async function getAdminActivity() {
  return apiRequest('/api/admin/activity')
}

export async function reconcileAdminMatches() {
  return apiRequest('/api/admin/matches/reconcile', {
    method: 'POST',
  })
}
