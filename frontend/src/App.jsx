import { useCallback, useEffect, useState } from 'react'
import './App.css'
import { AuthModal } from './components/AuthModal'
import { ItemDetailModal } from './components/ItemDetailModal'
import { ItemImage } from './components/ItemImage'
import { ReportItemModal } from './components/ReportItemModal'
import { ApiError, getAuthenticatedUser, getItems } from './lib/api'
import { supabase } from './lib/supabase'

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
  const [searchQuery, setSearchQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [feedbackMessage, setFeedbackMessage] = useState('')

  const [session, setSession] = useState(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState('')
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [isVerifyingApi, setIsVerifyingApi] = useState(false)
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false)
  const [authPromptMessage, setAuthPromptMessage] = useState('')

  const [items, setItems] = useState([])
  const [itemsLoading, setItemsLoading] = useState(false)
  const [itemsError, setItemsError] = useState('')

  const [reportModalType, setReportModalType] = useState(null)
  const [selectedItem, setSelectedItem] = useState(null)

  const currentUser = session?.user ?? null
  const displayName =
    currentUser?.user_metadata?.full_name || currentUser?.email || 'Campus User'

  useEffect(() => {
    let isMounted = true

    async function loadSession() {
      try {
        const { data, error } = await supabase.auth.getSession()
        if (!isMounted) return

        if (error) {
          setAuthError('Unable to restore your saved login session.')
        } else {
          setSession(data.session ?? null)
        }
      } catch {
        if (isMounted) {
          setAuthError('Unable to restore your saved login session.')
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
      setAuthError('')

      if (!nextSession?.access_token) {
        setItems([])
        setItemsError('')
        setItemsLoading(false)
        setSelectedItem(null)
        setReportModalType(null)
      }
    })

    return () => {
      isMounted = false
      subscription.unsubscribe()
    }
  }, [])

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
      const payload = await getItems({ limit: 24 })
      setItems(payload.items ?? [])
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
  }, [session?.access_token])

  useEffect(() => {
    if (authLoading || !session?.access_token) return

    let isMounted = true

    async function fetchInitialItems() {
      setItemsLoading(true)
      setItemsError('')

      try {
        const payload = await getItems({ limit: 24 })
        if (isMounted) {
          setItems(payload.items ?? [])
        }
      } catch (error) {
        if (!isMounted) return
        if (error instanceof ApiError && error.status === 401) {
          setItems([])
          setItemsError('Your session expired. Please sign in again to view items.')
          return
        }
        setItemsError(error.message || 'Unable to load reported items.')
      } finally {
        if (isMounted) {
          setItemsLoading(false)
        }
      }
    }

    fetchInitialItems()

    return () => {
      isMounted = false
    }
  }, [authLoading, session?.access_token])

  const normalizedQuery = searchQuery.trim().toLowerCase()

  const filteredItems = items.filter((item) => {
    if (typeFilter !== 'all' && item.type !== typeFilter) {
      return false
    }

    if (!normalizedQuery) return true

    return (
      item.title.toLowerCase().includes(normalizedQuery) ||
      item.description.toLowerCase().includes(normalizedQuery) ||
      item.location.toLowerCase().includes(normalizedQuery) ||
      item.category.toLowerCase().includes(normalizedQuery) ||
      item.type.toLowerCase().includes(normalizedQuery) ||
      item.status.toLowerCase().includes(normalizedQuery)
    )
  })

  function scrollToSection(sectionId) {
    const element = document.getElementById(sectionId)
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' })
    }
  }

  function handleSearchSubmit(event) {
    event.preventDefault()
    scrollToSection('recent-items')
  }

  function handleResetSearch() {
    setSearchQuery('')
    setTypeFilter('all')
    setFeedbackMessage('')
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
    setFeedbackMessage('')
    setReportModalType(type)
  }

  function handleAuthExpired(message) {
    setAuthError(message)
    openAuthModal(message)
  }

  async function handleLogout() {
    setIsLoggingOut(true)
    setAuthError('')

    try {
      const { error } = await supabase.auth.signOut()
      if (error) {
        setAuthError(error.message)
        return
      }
      setFeedbackMessage('You have been signed out.')
    } catch {
      setAuthError('Failed to sign out. Please try again.')
    } finally {
      setIsLoggingOut(false)
    }
  }

  async function handleVerifyBackendSession() {
    if (!session?.access_token) return

    setIsVerifyingApi(true)
    setAuthError('')

    try {
      const payload = await getAuthenticatedUser()
      const verifiedUser = payload.user
      setFeedbackMessage(
        `Backend API verified user: ${verifiedUser.fullName || verifiedUser.email} (${verifiedUser.email})`
      )
    } catch (error) {
      setAuthError(error.message || 'Backend session verification failed.')
    } finally {
      setIsVerifyingApi(false)
    }
  }

  return (
    <div className="page-wrapper">
      <header className="navbar">
        <div className="navbar-inner">
          <a
            href="#home"
            className="brand"
            onClick={(event) => {
              event.preventDefault()
              handleResetSearch()
              scrollToSection('home')
            }}
          >
            <span className="brand-badge" aria-hidden="true">
              CLF
            </span>
            <span className="brand-name">Campus Lost &amp; Found</span>
          </a>

          <nav className="nav-links" aria-label="Main navigation">
            <button
              type="button"
              className="nav-link"
              onClick={() => {
                setFeedbackMessage('')
                scrollToSection('home')
              }}
            >
              Home
            </button>
            <button
              type="button"
              className="nav-link"
              onClick={() => {
                setFeedbackMessage('')
                scrollToSection('recent-items')
              }}
            >
              Browse Items
            </button>
            <button
              type="button"
              className="nav-link"
              onClick={() => handleOpenReport('lost')}
            >
              Report Lost Item
            </button>
            <button
              type="button"
              className="nav-link"
              onClick={() => handleOpenReport('found')}
            >
              Report Found Item
            </button>

            {authLoading ? (
              <span className="auth-status-pill">Checking session...</span>
            ) : currentUser ? (
              <div className="nav-user-group">
                <span className="nav-user-chip" title={currentUser.email || ''}>
                  {displayName}
                </span>
                <button
                  type="button"
                  className="logout-btn"
                  onClick={handleLogout}
                  disabled={isLoggingOut}
                >
                  {isLoggingOut ? 'Logging out...' : 'Logout'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="login-btn"
                onClick={() => openAuthModal('')}
              >
                Login
              </button>
            )}
          </nav>
        </div>
      </header>

      {currentUser && (
        <div className="session-bar">
          <div className="session-info">
            <span className="session-dot" aria-hidden="true"></span>
            <span>
              Signed in as <strong>{displayName}</strong> ({currentUser.email})
            </span>
          </div>
          <button
            type="button"
            className="verify-api-btn"
            onClick={handleVerifyBackendSession}
            disabled={isVerifyingApi}
          >
            {isVerifyingApi ? 'Verifying...' : 'Verify Backend Session'}
          </button>
        </div>
      )}

      {authError && (
        <div className="error-banner" role="alert">
          <span>{authError}</span>
          <button
            type="button"
            className="error-close"
            onClick={() => setAuthError('')}
            aria-label="Dismiss error"
          >
            Dismiss
          </button>
        </div>
      )}

      {feedbackMessage && (
        <div className="feedback-banner" role="status">
          <span>{feedbackMessage}</span>
          <button
            type="button"
            className="feedback-close"
            onClick={() => setFeedbackMessage('')}
            aria-label="Dismiss message"
          >
            Dismiss
          </button>
        </div>
      )}

      <main>
        <section id="home" className="hero-section">
          <div className="hero-content">
            <span className="hero-pill">Campus Community Board</span>
            <h1 className="hero-title">Lost Something on Campus?</h1>
            <p className="hero-subtitle">
              Search recently reported belongings, check campus buildings, or
              post a lost or found item so it gets back to its owner faster.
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
          </div>
        </section>

        <section id="recent-items" className="items-section">
          <div className="section-header">
            <div>
              <h2 className="section-title">Recently Reported Items</h2>
              <p className="section-subtitle">
                {authLoading
                  ? 'Checking your campus session...'
                  : !currentUser
                    ? 'Sign in with your campus account to view live reports.'
                    : itemsLoading
                      ? 'Loading open campus reports...'
                      : `Showing ${filteredItems.length} of ${items.length} open campus reports`}
              </p>
            </div>

            {currentUser && (
              <div className="filter-bar">
                <div className="type-filter-group" role="group" aria-label="Filter by report type">
                  {['all', 'lost', 'found'].map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`filter-pill ${
                        typeFilter === option ? 'filter-pill-active' : ''
                      }`}
                      onClick={() => setTypeFilter(option)}
                    >
                      {option === 'all'
                        ? 'All'
                        : option === 'lost'
                          ? 'Lost'
                          : 'Found'}
                    </button>
                  ))}
                </div>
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
            <div className="items-grid" aria-busy="true" aria-label="Loading items">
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
                Campus item reports are protected for authenticated students and
                staff. Sign in to browse open reports or submit your own.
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
          ) : items.length === 0 ? (
            <div className="empty-state">
              <p>
                No open lost or found items have been reported yet. Be the first
                to post a report!
              </p>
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
            </div>
          ) : filteredItems.length > 0 ? (
            <div className="items-grid">
              {filteredItems.map((item) => {
                const isOwner = item.user_id === currentUser.id
                return (
                  <article key={item.id} className="item-card">
                    <div className="item-card-top">
                      <div className="item-card-badges">
                        <span
                          className={`status-badge ${
                            item.type === 'lost' ? 'badge-lost' : 'badge-found'
                          }`}
                        >
                          {item.type}
                        </span>
                        {isOwner && <span className="owner-chip">Yours</span>}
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
          ) : (
            <div className="empty-state">
              <p>
                No open reports match your current search or filter
                {searchQuery ? (
                  <>
                    {' '}
                    (<strong>&ldquo;{searchQuery}&rdquo;</strong>)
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
          onAuthSuccess={(message) => setFeedbackMessage(message)}
        />
      )}

      {reportModalType && (
        <ReportItemModal
          initialType={reportModalType}
          onClose={() => setReportModalType(null)}
          onAuthExpired={handleAuthExpired}
          onSuccess={(createdItem) => {
            setReportModalType(null)
            setFeedbackMessage(
              `Reported "${createdItem.title}" (${createdItem.type}).`
            )
            loadItems()
            scrollToSection('recent-items')
          }}
        />
      )}

      {selectedItem && (
        <ItemDetailModal
          itemId={selectedItem.id}
          initialItem={selectedItem}
          currentUserId={currentUser?.id ?? null}
          onClose={() => setSelectedItem(null)}
          onAuthExpired={handleAuthExpired}
          onUpdated={(updatedItem) => {
            setFeedbackMessage(`Updated "${updatedItem.title}".`)
            loadItems()
          }}
          onDeleted={(deletedItem, cleanupResult) => {
            setSelectedItem(null)
            if (deletedItem.image_path && cleanupResult && !cleanupResult.removed) {
              setFeedbackMessage(
                `Deleted "${deletedItem.title}". Note: attached photo cleanup could not be confirmed.`
              )
            } else {
              setFeedbackMessage(`Deleted "${deletedItem.title}".`)
            }
            loadItems()
          }}
        />
      )}
    </div>
  )
}

export default App
