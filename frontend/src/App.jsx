import { useCallback, useEffect, useState } from 'react'
import './App.css'
import { AdminDashboardSection } from './components/AdminDashboardSection'
import { AuthModal } from './components/AuthModal'
import { ClaimItemModal } from './components/ClaimItemModal'
import { ItemDetailModal } from './components/ItemDetailModal'
import { ItemImage } from './components/ItemImage'
import { MatchesSection } from './components/MatchesSection'
import { MyClaimsSection } from './components/MyClaimsSection'
import { MyReportsSection } from './components/MyReportsSection'
import { Navbar } from './components/Navbar'
import { NotificationsSection } from './components/NotificationsSection'
import { ProfileSettingsSection } from './components/ProfileSettingsSection'
import { ReportItemModal } from './components/ReportItemModal'
import { ToastContainer } from './components/ToastContainer'
import {
  ApiError,
  confirmItemRecovery,
  getAuthenticatedUser,
  getItemById,
  getItems,
  getMyClaims,
  getMyItems,
  getMyMatches,
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  refreshMyMatches,
  updateMatchStatus,
} from './lib/api'
import { clearSignedImageUrlCache } from './lib/storage'
import { supabase } from './lib/supabase'

const CATEGORIES = [
  'All Categories',
  'Electronics',
  'Keys',
  'Water Bottle',
  'Books',
  'ID / Cards',
  'Bags',
  'Clothing',
  'Accessories',
  'Other',
]

function formatReportDate(isoString) {
  if (!isoString) return 'Recently'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return 'Recently'
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function App() {
  const [activeTab, setActiveTab] = useState('browse')
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('open')
  const [categoryFilter, setCategoryFilter] = useState('All Categories')
  const [sortOrder, setSortOrder] = useState('newest')
  const [page, setPage] = useState(1)
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 9,
    total: 0,
    totalPages: 1,
  })
  const [toasts, setToasts] = useState([])

  const [session, setSession] = useState(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [verifiedFullName, setVerifiedFullName] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [roleLoading, setRoleLoading] = useState(false)
  const [roleError, setRoleError] = useState('')
  const [roleRetryNonce, setRoleRetryNonce] = useState(0)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false)
  const [authPromptMessage, setAuthPromptMessage] = useState('')

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id))
  }, [])

  const addToast = useCallback((message, type = 'info', options = {}) => {
    if (!message) return
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    setToasts((prev) => [
      ...prev.slice(-4),
      {
        id,
        message,
        type,
        duration: options.duration ?? 5000,
        actionLabel: options.actionLabel,
        onAction: options.onAction,
      },
    ])
  }, [])

  const [items, setItems] = useState([])
  const [itemsLoading, setItemsLoading] = useState(false)
  const [itemsError, setItemsError] = useState('')

  const [myItems, setMyItems] = useState([])
  const [myItemsLoading, setMyItemsLoading] = useState(false)
  const [myItemsError, setMyItemsError] = useState('')

  const [myClaims, setMyClaims] = useState([])
  const [claimsLoading, setClaimsLoading] = useState(false)
  const [claimsError, setClaimsError] = useState('')
  const [recoveringItemId, setRecoveringItemId] = useState(null)

  const [myMatches, setMyMatches] = useState([])
  const [matchesLoading, setMatchesLoading] = useState(false)
  const [matchesRefreshing, setMatchesRefreshing] = useState(false)
  const [matchesRefreshSummary, setMatchesRefreshSummary] = useState('')
  const [matchesError, setMatchesError] = useState('')
  const [updatingMatchId, setUpdatingMatchId] = useState(null)

  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [notificationsMigrationPending, setNotificationsMigrationPending] =
    useState(false)
  const [notificationsLoading, setNotificationsLoading] = useState(false)
  const [notificationsError, setNotificationsError] = useState('')

  const [reportModalType, setReportModalType] = useState(null)
  const [selectedItem, setSelectedItem] = useState(null)
  const [claimModalItem, setClaimModalItem] = useState(null)

  const currentUser = session?.user ?? null
  const displayName =
    verifiedFullName ||
    currentUser?.user_metadata?.full_name ||
    currentUser?.email ||
    'Campus User'

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchQuery])

  useEffect(() => {
    let isMounted = true

    async function loadSession() {
      try {
        const { data, error } = await supabase.auth.getSession()
        if (!isMounted) return

        if (error) {
          addToast('Unable to restore your saved login session.', 'error')
        } else {
          setSession(data.session ?? null)
        }
      } catch {
        if (isMounted) {
          addToast('Unable to restore your saved login session.', 'error')
        }
      } finally {
        if (isMounted) {
          setAuthLoading(false)
        }
      }
    }

    loadSession()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!isMounted) return

      setSession(nextSession ?? null)
      setAuthLoading(false)

      if (!nextSession?.access_token) {
        clearSignedImageUrlCache()
        setIsAdmin(false)
        setRoleLoading(false)
        setRoleError('')
        setVerifiedFullName('')
        setItems([])
        setItemsError('')
        setItemsLoading(false)
        setMyItems([])
        setMyItemsError('')
        setMyClaims([])
        setClaimsError('')
        setMyMatches([])
        setMatchesRefreshSummary('')
        setMatchesError('')
        setNotifications([])
        setUnreadCount(0)
        setSelectedItem(null)
        setReportModalType(null)
        setClaimModalItem(null)
        setActiveTab((prev) => (prev === 'admin' ? 'browse' : prev))
      }
    })

    return () => {
      isMounted = false
      subscription.unsubscribe()
    }
  }, [addToast])

  const loadItems = useCallback(async () => {
    if (!session?.access_token) {
      setItems([])
      setItemsError('')
      setItemsLoading(false)
      return
    }

    setItemsLoading(true)
    setItemsError('')

    try {
      const payload = await getItems({
        type: typeFilter === 'all' ? undefined : typeFilter,
        status: statusFilter,
        category:
          categoryFilter === 'All Categories' ? undefined : categoryFilter,
        search: debouncedSearch || undefined,
        sort: sortOrder,
        page,
        limit: 9,
      })
      setItems(payload.items ?? [])
      if (payload.pagination) {
        setPagination(payload.pagination)
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setItems([])
        setItemsError('Your session expired. Please sign in again to view items.')
        return
      }
      setItemsError(error.message || 'Unable to load reported items.')
    } finally {
      setItemsLoading(false)
    }
  }, [
    session?.access_token,
    typeFilter,
    statusFilter,
    categoryFilter,
    debouncedSearch,
    sortOrder,
    page,
  ])

  const loadMyItems = useCallback(async () => {
    if (!session?.access_token) {
      setMyItems([])
      return
    }
    setMyItemsLoading(true)
    setMyItemsError('')
    try {
      const list = await getMyItems()
      setMyItems(list)
    } catch (error) {
      setMyItemsError(error.message || 'Unable to load your reports.')
    } finally {
      setMyItemsLoading(false)
    }
  }, [session?.access_token])

  const loadMyClaims = useCallback(async () => {
    if (!session?.access_token) {
      setMyClaims([])
      return
    }
    setClaimsLoading(true)
    setClaimsError('')
    try {
      const claims = await getMyClaims()
      setMyClaims(claims)
    } catch (error) {
      setClaimsError(error.message || 'Unable to load your claims.')
    } finally {
      setClaimsLoading(false)
    }
  }, [session?.access_token])

  const loadMyMatches = useCallback(async () => {
    if (!session?.access_token) {
      setMyMatches([])
      return
    }
    setMatchesLoading(true)
    setMatchesError('')
    try {
      const res = await getMyMatches()
      setMyMatches(res?.matches ?? [])
    } catch (error) {
      setMatchesError(error.message || 'Unable to load potential matches.')
    } finally {
      setMatchesLoading(false)
    }
  }, [session?.access_token])

  const loadNotifications = useCallback(async () => {
    if (!session?.access_token) {
      setNotifications([])
      setUnreadCount(0)
      return
    }
    setNotificationsLoading(true)
    setNotificationsError('')
    try {
      const res = await getNotifications()
      setNotifications(res?.notifications ?? [])
      setUnreadCount(res?.unreadCount ?? 0)
      setNotificationsMigrationPending(Boolean(res?.migrationPending))
    } catch (error) {
      setNotificationsError(error.message || 'Unable to load notifications.')
    } finally {
      setNotificationsLoading(false)
    }
  }, [session?.access_token])

  const handleRefreshMyMatches = useCallback(async () => {
    if (!session?.access_token) return
    setMatchesRefreshing(true)
    setMatchesError('')
    setMatchesRefreshSummary('')
    try {
      const res = await refreshMyMatches()
      setMyMatches(res?.matches ?? [])
      const s = res?.summary
      if (s) {
        const engine =
          s.mode === 'ai_provider' ? 'AI provider' : 'deterministic fallback'
        const summary = `Scanned ${s.itemsChecked} open ${
          s.itemsChecked === 1 ? 'report' : 'reports'
        } (${s.evaluatedPairs} opposite-type checks via ${engine}): ${
          s.matchedCount
        } potential ${s.matchedCount === 1 ? 'match' : 'matches'} (${
          s.matchesSaved
        } newly saved).`
        setMatchesRefreshSummary(summary)
        addToast(summary, 'info')
      }
      await loadNotifications()
    } catch (error) {
      const message = error.message || 'Unable to refresh potential matches.'
      setMatchesError(message)
      addToast(message, 'error')
    } finally {
      setMatchesRefreshing(false)
    }
  }, [session?.access_token, loadNotifications, addToast])

  const loadVerifiedRole = useCallback(async () => {
    if (!session?.access_token) {
      setIsAdmin(false)
      setRoleLoading(false)
      setRoleError('')
      return
    }

    setRoleLoading(true)
    setRoleError('')

    try {
      const payload = await getAuthenticatedUser()
      const verifiedUser = payload?.user
      if (!verifiedUser) {
        throw new Error('Backend did not return verified user details.')
      }
      setIsAdmin(Boolean(verifiedUser.isAdmin))
      if (verifiedUser.fullName) {
        setVerifiedFullName(verifiedUser.fullName)
      }
    } catch (error) {
      setIsAdmin(false)
      if (error instanceof ApiError && error.status === 401) {
        addToast('Your session expired. Please sign in again.', 'warning')
        setIsAuthModalOpen(true)
        return
      }
      const message =
        error?.message ||
        'Unable to verify your campus account role with the backend API.'
      setRoleError(message)
      addToast(message, 'warning', {
        actionLabel: 'Retry',
        onAction: () => {
          setRoleRetryNonce((n) => n + 1)
        },
      })
    } finally {
      setRoleLoading(false)
    }
  }, [session?.access_token, addToast])

  useEffect(() => {
    if (authLoading || !session?.access_token) return
    const timer = setTimeout(() => {
      loadVerifiedRole()
    }, 0)
    return () => clearTimeout(timer)
  }, [authLoading, session?.access_token, roleRetryNonce, loadVerifiedRole])

  useEffect(() => {
    if (authLoading || !session?.access_token) return
    const timer = setTimeout(() => {
      loadItems()
    }, 0)
    return () => clearTimeout(timer)
  }, [authLoading, session?.access_token, loadItems])

  useEffect(() => {
    if (authLoading || !session?.access_token) return

    const timer = setTimeout(() => {
      void Promise.allSettled([
        loadMyItems(),
        loadMyClaims(),
        loadMyMatches(),
        loadNotifications(),
      ])
    }, 0)

    return () => {
      clearTimeout(timer)
    }
  }, [
    authLoading,
    session?.access_token,
    loadMyItems,
    loadMyClaims,
    loadMyMatches,
    loadNotifications,
  ])

  function refreshAllUserData() {
    loadItems()
    loadMyItems()
    loadMyClaims()
    loadMyMatches()
    loadNotifications()
  }

  function handleSearchSubmit(event) {
    event.preventDefault()
    setActiveTab('browse')
    setDebouncedSearch(searchQuery.trim())
    setPage(1)
    const element = document.getElementById('recent-items')
    if (element) element.scrollIntoView({ behavior: 'smooth' })
  }

  function handleResetSearch() {
    setSearchQuery('')
    setDebouncedSearch('')
    setTypeFilter('all')
    setStatusFilter('open')
    setCategoryFilter('All Categories')
    setSortOrder('newest')
    setPage(1)
  }

  function openAuthModal(prompt = '') {
    setAuthPromptMessage(prompt)
    setIsAuthModalOpen(true)
  }

  function handleOpenReport(type) {
    if (!currentUser) {
      openAuthModal(
        `Please sign in or create a student account before reporting a ${type} item.`
      )
      return
    }
    setReportModalType(type)
  }

  function handleAuthExpired(message) {
    addToast(message, 'warning')
    openAuthModal(message)
  }

  async function handleLogout() {
    setIsLoggingOut(true)

    try {
      clearSignedImageUrlCache()
      setIsAdmin(false)
      setRoleError('')
      setVerifiedFullName('')
      setActiveTab('browse')
      const { error } = await supabase.auth.signOut()
      if (error) {
        addToast(error.message, 'error')
        return
      }
      addToast('Signed out and local image cache cleared.', 'info')
    } catch {
      addToast('Failed to sign out. Please try again.', 'error')
    } finally {
      setIsLoggingOut(false)
    }
  }

  async function handleConfirmRecoveryFromClaims(itemId) {
    setRecoveringItemId(itemId)
    try {
      await confirmItemRecovery(itemId)
      addToast('Recovery confirmed! Item is now marked as resolved.', 'success')
      refreshAllUserData()
    } catch (err) {
      addToast(err.message || 'Unable to confirm recovery.', 'error')
    } finally {
      setRecoveringItemId(null)
    }
  }

  async function handleUpdateMatch(matchId, status) {
    setUpdatingMatchId(matchId)
    try {
      await updateMatchStatus(matchId, status)
      addToast(`Match marked as ${status}.`, 'success')
      await loadMyMatches()
    } catch (err) {
      addToast(err.message || 'Unable to update match status.', 'error')
    } finally {
      setUpdatingMatchId(null)
    }
  }

  async function handleMarkRead(notificationId) {
    try {
      await markNotificationRead(notificationId)
      await loadNotifications()
    } catch (err) {
      addToast(err.message || 'Unable to update notification.', 'error')
    }
  }

  async function handleMarkAllRead() {
    try {
      await markAllNotificationsRead()
      addToast('All notifications marked as read.', 'success')
      await loadNotifications()
    } catch (err) {
      addToast(err.message || 'Unable to mark notifications read.', 'error')
    }
  }

  async function handleInspectItemById(itemId) {
    try {
      const fresh = await getItemById(itemId)
      setSelectedItem(fresh)
    } catch (err) {
      addToast(err.message || 'Related report is no longer available.', 'error')
    }
  }

  const suggestedMatchesCount = myMatches.filter(
    (m) => m.status === 'suggested'
  ).length

  return (
    <div className="page-wrapper">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onBrandClick={() => {
          setActiveTab('browse')
          handleResetSearch()
        }}
        onOpenReport={handleOpenReport}
        onOpenLogin={() => openAuthModal('')}
        onLogout={handleLogout}
        currentUser={currentUser}
        displayName={displayName}
        authLoading={authLoading}
        roleLoading={roleLoading}
        isAdmin={isAdmin}
        isLoggingOut={isLoggingOut}
        suggestedMatchesCount={suggestedMatchesCount}
        unreadCount={unreadCount}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      <main>
        {activeTab === 'browse' && (
          <>
            <section id="home" className="hero-section">
              <div className="hero-content">
                <span className="hero-pill">Campus Community Board</span>
                <h1 className="hero-title">Lost Something on Campus?</h1>
                <p className="hero-subtitle">
                  Search reported belongings, get AI-assisted lost &amp; found
                  suggestions, submit verified ownership claims, and recover
                  campus items safely.
                </p>

                <form className="search-form" onSubmit={handleSearchSubmit}>
                  <input
                    type="text"
                    className="search-input"
                    placeholder="Search by item, location, category, or description..."
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    aria-label="Search lost and found items"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      className="clear-search-btn"
                      onClick={() => setSearchQuery('')}
                    >
                      Clear
                    </button>
                  )}
                  <button type="submit" className="search-submit-btn">
                    Search
                  </button>
                </form>

                <div className="hero-actions">
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => handleOpenReport('lost')}
                  >
                    Report Lost Item
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => handleOpenReport('found')}
                  >
                    Report Found Item
                  </button>
                </div>

                {currentUser && (
                  <div className="dashboard-quick-stats">
                    <button
                      type="button"
                      className="quick-stat-pill"
                      onClick={() => setActiveTab('my-reports')}
                    >
                      <strong>{myItems.length}</strong> My Reports
                    </button>
                    <button
                      type="button"
                      className="quick-stat-pill"
                      onClick={() => setActiveTab('my-claims')}
                    >
                      <strong>{myClaims.length}</strong> My Claims
                    </button>
                    <button
                      type="button"
                      className="quick-stat-pill"
                      onClick={() => setActiveTab('matches')}
                    >
                      <strong>{suggestedMatchesCount}</strong> Suggested Matches
                    </button>
                    <button
                      type="button"
                      className="quick-stat-pill"
                      onClick={() => setActiveTab('notifications')}
                    >
                      <strong>{unreadCount}</strong> Unread Alerts
                    </button>
                  </div>
                )}
              </div>
            </section>

            <section id="recent-items" className="items-section">
              <div className="section-header">
                <div>
                  <h2 className="section-title">Browse Campus Reports</h2>
                  <p className="section-subtitle">
                    {authLoading
                      ? 'Checking your campus session...'
                      : !currentUser
                        ? 'Sign in with your campus account to view live reports.'
                        : itemsLoading
                          ? 'Loading campus reports...'
                          : `Showing ${items.length} of ${pagination.total} matching reports`}
                  </p>
                </div>

                {currentUser && (
                  <div className="filter-bar">
                    <div
                      className="type-filter-group"
                      role="group"
                      aria-label="Filter by report type"
                    >
                      {['all', 'lost', 'found'].map((option) => (
                        <button
                          key={option}
                          type="button"
                          className={`filter-pill ${
                            typeFilter === option ? 'filter-pill-active' : ''
                          }`}
                          onClick={() => {
                            setTypeFilter(option)
                            setPage(1)
                          }}
                        >
                          {option === 'all'
                            ? 'All'
                            : option === 'lost'
                              ? 'Lost'
                              : 'Found'}
                        </button>
                      ))}
                    </div>

                    <select
                      className="filter-select"
                      aria-label="Filter by category"
                      value={categoryFilter}
                      onChange={(e) => {
                        setCategoryFilter(e.target.value)
                        setPage(1)
                      }}
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>

                    <select
                      className="filter-select"
                      aria-label="Filter by status"
                      value={statusFilter}
                      onChange={(e) => {
                        setStatusFilter(e.target.value)
                        setPage(1)
                      }}
                    >
                      <option value="open">Open Only</option>
                      <option value="claimed">Claimed</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Closed</option>
                      <option value="all">All Statuses</option>
                    </select>

                    <select
                      className="filter-select"
                      aria-label="Sort reports"
                      value={sortOrder}
                      onChange={(e) => {
                        setSortOrder(e.target.value)
                        setPage(1)
                      }}
                    >
                      <option value="newest">Newest First</option>
                      <option value="oldest">Oldest First</option>
                    </select>

                    <button
                      type="button"
                      className="refresh-btn"
                      onClick={loadItems}
                      disabled={itemsLoading}
                    >
                      {itemsLoading ? 'Refreshing...' : 'Refresh'}
                    </button>
                  </div>
                )}
              </div>

              {authLoading || itemsLoading ? (
                <div
                  className="items-grid"
                  aria-busy="true"
                  aria-label="Loading items"
                >
                  {[1, 2, 3].map((skeletonId) => (
                    <div key={skeletonId} className="item-card skeleton-card">
                      <div className="skeleton-line skeleton-short"></div>
                      <div className="skeleton-line skeleton-wide"></div>
                      <div className="skeleton-line"></div>
                      <div className="skeleton-line skeleton-short"></div>
                    </div>
                  ))}
                </div>
              ) : !currentUser ? (
                <div className="empty-state">
                  <p>
                    Campus item reports are protected for authenticated students
                    and staff. Sign in to browse reports or submit your own.
                  </p>
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => openAuthModal('')}
                  >
                    Login or Sign Up to Browse
                  </button>
                </div>
              ) : itemsError ? (
                <div className="empty-state error-state">
                  <p>{itemsError}</p>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={loadItems}
                  >
                    Retry Loading Items
                  </button>
                </div>
              ) : items.length > 0 ? (
                <>
                  <div className="items-grid">
                    {items.map((item) => {
                      const isOwner = Boolean(item.is_owner)
                      return (
                        <article key={item.id} className="item-card">
                          <div className="item-card-top">
                            <div className="item-card-badges">
                              <span
                                className={`status-badge ${
                                  item.type === 'lost'
                                    ? 'badge-lost'
                                    : 'badge-found'
                                }`}
                              >
                                {item.type}
                              </span>
                              <span className="status-chip">{item.status}</span>
                              {isOwner && (
                                <span className="owner-chip">Yours</span>
                              )}
                            </div>
                            <span className="item-time">
                              {formatReportDate(item.created_at)}
                            </span>
                          </div>

                          <h3 className="item-title">{item.title}</h3>

                          {item.image_path && (
                            <div className="card-image-wrapper">
                              <ItemImage
                                imagePath={item.image_path}
                                alt={item.title}
                                className="card-item-image"
                              />
                            </div>
                          )}

                          <p className="item-description">{item.description}</p>

                          <div className="item-meta">
                            <span>
                              <strong>Category:</strong> {item.category}
                            </span>
                            <span>
                              <strong>Location:</strong> {item.location}
                            </span>
                          </div>

                          <button
                            type="button"
                            className="card-btn"
                            onClick={() => setSelectedItem(item)}
                          >
                            View Details
                          </button>
                        </article>
                      )
                    })}
                  </div>

                  {pagination.totalPages > 1 && (
                    <div className="pagination-bar">
                      <button
                        type="button"
                        className="refresh-btn"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </button>
                      <span className="pagination-info">
                        Page {pagination.page} of {pagination.totalPages}
                      </span>
                      <button
                        type="button"
                        className="refresh-btn"
                        disabled={page >= pagination.totalPages}
                        onClick={() =>
                          setPage((p) => Math.min(pagination.totalPages, p + 1))
                        }
                      >
                        Next
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="empty-state">
                  <p>
                    No reports match your current filters
                    {debouncedSearch ? (
                      <>
                        {' '}
                        (<strong>&ldquo;{debouncedSearch}&rdquo;</strong>)
                      </>
                    ) : null}
                    .
                  </p>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={handleResetSearch}
                  >
                    Clear Search &amp; Filters
                  </button>
                </div>
              )}
            </section>
          </>
        )}

        {activeTab === 'my-reports' && (
          <MyReportsSection
            isAuthenticated={Boolean(currentUser)}
            authLoading={authLoading}
            items={myItems}
            isLoading={myItemsLoading}
            error={myItemsError}
            onRetry={loadMyItems}
            onOpenLogin={() => openAuthModal('')}
            onOpenReport={handleOpenReport}
            onViewItem={(item) => setSelectedItem(item)}
          />
        )}

        {activeTab === 'my-claims' && (
          <MyClaimsSection
            isAuthenticated={Boolean(currentUser)}
            authLoading={authLoading}
            claims={myClaims}
            isLoading={claimsLoading}
            error={claimsError}
            onRetry={loadMyClaims}
            onOpenLogin={() => openAuthModal('')}
            onViewItem={(linkedItem) => setSelectedItem(linkedItem)}
            onConfirmRecovery={handleConfirmRecoveryFromClaims}
            recoveringItemId={recoveringItemId}
          />
        )}

        {activeTab === 'matches' && (
          <MatchesSection
            isAuthenticated={Boolean(currentUser)}
            authLoading={authLoading}
            matches={myMatches}
            isLoading={matchesLoading}
            isRefreshing={matchesRefreshing}
            refreshSummary={matchesRefreshSummary}
            error={matchesError}
            updatingMatchId={updatingMatchId}
            onRetry={loadMyMatches}
            onRefreshMatches={handleRefreshMyMatches}
            onOpenLogin={() => openAuthModal('')}
            onViewItem={(linkedItem) => handleInspectItemById(linkedItem.id)}
            onUpdateMatchStatus={handleUpdateMatch}
          />
        )}

        {activeTab === 'notifications' && (
          <NotificationsSection
            isAuthenticated={Boolean(currentUser)}
            authLoading={authLoading}
            notifications={notifications}
            unreadCount={unreadCount}
            migrationPending={notificationsMigrationPending}
            isLoading={notificationsLoading}
            error={notificationsError}
            onRetry={loadNotifications}
            onOpenLogin={() => openAuthModal('')}
            onMarkRead={handleMarkRead}
            onMarkAllRead={handleMarkAllRead}
            onInspectRelatedItem={handleInspectItemById}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileSettingsSection
            isAuthenticated={Boolean(currentUser)}
            currentUser={{
              email: currentUser?.email,
              fullName: displayName,
              avatarUrl: currentUser?.user_metadata?.avatar_url,
            }}
            isAdmin={isAdmin}
            roleLoading={roleLoading}
            onOpenLogin={() => openAuthModal('')}
            onProfileUpdated={(nextName) => {
              setVerifiedFullName(nextName)
              addToast('Profile display name updated.', 'success')
            }}
          />
        )}

        {activeTab === 'admin' && (
          <AdminDashboardSection
            isAuthenticated={Boolean(currentUser)}
            isAdmin={isAdmin}
            roleLoading={roleLoading}
            roleError={roleError}
            onRetryRoleCheck={loadVerifiedRole}
            onViewItem={(item) => setSelectedItem(item)}
            onToast={addToast}
          />
        )}
      </main>

      <footer className="footer">
        <p>Campus Lost &amp; Found &bull; Student &amp; Staff Item Recovery Portal</p>
      </footer>

      {isAuthModalOpen && (
        <AuthModal
          promptMessage={authPromptMessage}
          onClose={() => {
            setIsAuthModalOpen(false)
            setAuthPromptMessage('')
          }}
          onAuthSuccess={(message) => addToast(message, 'success')}
        />
      )}

      {reportModalType && (
        <ReportItemModal
          initialType={reportModalType}
          onClose={() => setReportModalType(null)}
          onAuthExpired={handleAuthExpired}
          onSuccess={(createdItem) => {
            setReportModalType(null)
            addToast(
              `Reported "${createdItem.title}" (${createdItem.type}). AI matching is running in the background.`,
              'success'
            )
            refreshAllUserData()
            setActiveTab('browse')
          }}
        />
      )}

      {selectedItem && (
        <ItemDetailModal
          itemId={selectedItem.id}
          initialItem={selectedItem}
          currentUserId={currentUser?.id ?? null}
          hasPendingClaim={myClaims.some(
            (claim) =>
              claim.item_id === selectedItem.id && claim.status === 'pending'
          )}
          hasApprovedClaim={myClaims.some(
            (claim) =>
              claim.item_id === selectedItem.id && claim.status === 'approved'
          )}
          onClose={() => setSelectedItem(null)}
          onAuthExpired={handleAuthExpired}
          onUpdated={(updatedItem) => {
            addToast(`Updated "${updatedItem.title}".`, 'success')
            refreshAllUserData()
          }}
          onDeleted={(deletedItem, cleanupResult) => {
            setSelectedItem(null)
            if (deletedItem.image_path && cleanupResult && !cleanupResult.removed) {
              addToast(
                `Deleted "${deletedItem.title}". Note: attached photo cleanup could not be confirmed.`,
                'warning'
              )
            } else {
              addToast(`Deleted "${deletedItem.title}".`, 'success')
            }
            refreshAllUserData()
          }}
          onOpenClaimModal={(targetItem) => {
            setSelectedItem(null)
            setClaimModalItem(targetItem)
          }}
          onClaimReviewed={(_updatedItem, review) => {
            addToast(
              review.claim_status === 'approved'
                ? 'Claim approved and item marked as claimed.'
                : 'Claim rejected.',
              'success'
            )
            refreshAllUserData()
          }}
        />
      )}

      {claimModalItem && (
        <ClaimItemModal
          item={claimModalItem}
          currentUserId={currentUser?.id ?? null}
          onClose={() => setClaimModalItem(null)}
          onAuthExpired={handleAuthExpired}
          onSuccess={(_claim, claimedItem) => {
            setClaimModalItem(null)
            addToast(
              `Submitted your claim for "${claimedItem.title}". Track its status under My Claims.`,
              'success'
            )
            refreshAllUserData()
            setActiveTab('my-claims')
          }}
        />
      )}
    </div>
  )
}

export default App
