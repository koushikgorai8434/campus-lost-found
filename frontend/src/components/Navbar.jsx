import { useEffect, useRef, useState } from 'react'

export function Navbar({
  activeTab,
  onSelectTab,
  onBrandClick,
  onOpenReport,
  onOpenLogin,
  onLogout,
  currentUser,
  displayName,
  authLoading,
  roleLoading,
  isAdmin,
  isLoggingOut,
  suggestedMatchesCount,
  unreadCount,
}) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const headerRef = useRef(null)

  useEffect(() => {
    if (!mobileOpen) return
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setMobileOpen(false)
      }
    }
    function handlePointerDown(event) {
      if (headerRef.current && !headerRef.current.contains(event.target)) {
        setMobileOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('pointerdown', handlePointerDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [mobileOpen])

  function navigateTo(tab) {
    onSelectTab(tab)
    setMobileOpen(false)
  }

  function handleReportClick(type) {
    setMobileOpen(false)
    onOpenReport(type)
  }

  function handleLoginClick() {
    setMobileOpen(false)
    onOpenLogin()
  }

  function handleLogoutClick() {
    setMobileOpen(false)
    onLogout()
  }

  const navItems = [
    { id: 'browse', label: 'Browse Items' },
    { id: 'my-reports', label: 'My Reports' },
    { id: 'my-claims', label: 'My Claims' },
    {
      id: 'matches',
      label: 'AI Matches',
      badge: suggestedMatchesCount > 0 ? suggestedMatchesCount : 0,
      badgeTone: 'primary',
    },
    {
      id: 'notifications',
      label: 'Notifications',
      badge: unreadCount > 0 ? unreadCount : 0,
      badgeTone: 'alert',
    },
  ]

  return (
    <header ref={headerRef} className="navbar">
      <div className="navbar-inner">
        <a
          href="#home"
          className="brand"
          onClick={(event) => {
            event.preventDefault()
            setMobileOpen(false)
            onBrandClick()
          }}
        >
          <img
            src="/brand-mark.svg"
            alt=""
            className="brand-mark"
            width="34"
            height="34"
            aria-hidden="true"
          />
          <span className="brand-name">Campus Lost &amp; Found</span>
        </a>

        <nav className="nav-primary" aria-label="Main navigation">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-link ${activeTab === item.id ? 'nav-link-active' : ''}`}
              aria-current={activeTab === item.id ? 'page' : undefined}
              onClick={() => navigateTo(item.id)}
            >
              <span>{item.label}</span>
              {item.badge > 0 && (
                <span
                  className={`nav-count-badge ${
                    item.badgeTone === 'alert' ? 'nav-count-alert' : ''
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          ))}

          {currentUser && !roleLoading && isAdmin && (
            <button
              type="button"
              className={`nav-link nav-link-admin ${
                activeTab === 'admin' ? 'nav-link-active' : ''
              }`}
              aria-current={activeTab === 'admin' ? 'page' : undefined}
              onClick={() => navigateTo('admin')}
            >
              Admin Dashboard
            </button>
          )}
        </nav>

        <div className="nav-utilities">
          <div className="nav-cta-group">
            <button
              type="button"
              className="nav-cta-lost"
              onClick={() => handleReportClick('lost')}
            >
              Report Lost
            </button>
            <button
              type="button"
              className="nav-cta-found"
              onClick={() => handleReportClick('found')}
            >
              Report Found
            </button>
          </div>

          <div className="nav-account-group">
            {authLoading ? (
              <span className="auth-status-pill">Loading...</span>
            ) : currentUser ? (
              <>
                <button
                  type="button"
                  className={`nav-profile-btn ${
                    activeTab === 'profile' ? 'nav-profile-btn-active' : ''
                  }`}
                  aria-current={activeTab === 'profile' ? 'page' : undefined}
                  aria-label="Profile settings"
                  title={currentUser.email || displayName}
                  onClick={() => navigateTo('profile')}
                >
                  <span className="nav-avatar" aria-hidden="true">
                    {(displayName || 'U').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="nav-profile-name">{displayName}</span>
                </button>
                <button
                  type="button"
                  className="logout-btn"
                  onClick={handleLogoutClick}
                  disabled={isLoggingOut}
                >
                  {isLoggingOut ? 'Signing out...' : 'Logout'}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="login-btn"
                onClick={handleLoginClick}
              >
                Login
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          className="nav-hamburger"
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav-drawer"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          onClick={() => setMobileOpen((prev) => !prev)}
        >
          <span className="hamburger-lines" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          {unreadCount > 0 && (
            <span className="nav-mobile-alert-dot" aria-hidden="true" />
          )}
        </button>
      </div>

      {mobileOpen && (
        <div
          id="mobile-nav-drawer"
          className="mobile-nav-drawer"
          role="navigation"
          aria-label="Mobile navigation"
        >
          <div className="mobile-nav-section">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`mobile-nav-link ${
                  activeTab === item.id ? 'nav-link-active' : ''
                }`}
                aria-current={activeTab === item.id ? 'page' : undefined}
                onClick={() => navigateTo(item.id)}
              >
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span
                    className={`nav-count-badge ${
                      item.badgeTone === 'alert' ? 'nav-count-alert' : ''
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            ))}

            <button
              type="button"
              className={`mobile-nav-link ${
                activeTab === 'profile' ? 'nav-link-active' : ''
              }`}
              aria-current={activeTab === 'profile' ? 'page' : undefined}
              onClick={() => navigateTo('profile')}
            >
              <span>Profile</span>
            </button>

            {currentUser && !roleLoading && isAdmin && (
              <button
                type="button"
                className={`mobile-nav-link nav-link-admin ${
                  activeTab === 'admin' ? 'nav-link-active' : ''
                }`}
                aria-current={activeTab === 'admin' ? 'page' : undefined}
                onClick={() => navigateTo('admin')}
              >
                <span>Admin Dashboard</span>
              </button>
            )}
          </div>

          <div className="mobile-nav-actions">
            <button
              type="button"
              className="nav-cta-lost mobile-cta-btn"
              onClick={() => handleReportClick('lost')}
            >
              Report Lost Item
            </button>
            <button
              type="button"
              className="nav-cta-found mobile-cta-btn"
              onClick={() => handleReportClick('found')}
            >
              Report Found Item
            </button>
          </div>

          <div className="mobile-nav-account">
            {currentUser ? (
              <>
                <span className="mobile-account-email">
                  <strong>{displayName}</strong>
                </span>
                <button
                  type="button"
                  className="logout-btn"
                  onClick={handleLogoutClick}
                  disabled={isLoggingOut}
                >
                  {isLoggingOut ? 'Signing out...' : 'Logout'}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="login-btn mobile-cta-btn"
                onClick={handleLoginClick}
              >
                Login
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  )
}
