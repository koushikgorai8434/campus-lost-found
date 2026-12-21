function formatTimestamp(isoString) {
  if (!isoString) return 'Recently'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return 'Recently'
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export function NotificationsSection({
  isAuthenticated,
  authLoading,
  notifications,
  unreadCount,
  migrationPending,
  isLoading,
  error,
  onRetry,
  onOpenLogin,
  onMarkRead,
  onMarkAllRead,
  onInspectRelatedItem,
}) {
  return (
    <section id="notifications" className="items-section">
      <div className="section-header">
        <div>
          <h2 className="section-title">Notifications</h2>
          <p className="section-subtitle">
            {authLoading
              ? 'Checking your campus session...'
              : !isAuthenticated
                ? 'Sign in to view match, claim, and recovery alerts.'
                : unreadCount > 0
                  ? `You have ${unreadCount} unread ${
                      unreadCount === 1 ? 'notification' : 'notifications'
                    }`
                  : 'All caught up with campus recovery alerts.'}
          </p>
        </div>

        {isAuthenticated && (
          <div className="section-header-actions">
            {unreadCount > 0 && (
              <button
                type="button"
                className="secondary-btn"
                onClick={onMarkAllRead}
                disabled={isLoading}
              >
                Mark All Read
              </button>
            )}
            <button
              type="button"
              className="refresh-btn"
              onClick={onRetry}
              disabled={isLoading}
            >
              {isLoading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        )}
      </div>

      {migrationPending && (
        <div className="auth-alert auth-alert-info" style={{ marginBottom: '1rem' }}>
          Database migration <code>202612180004_notifications_table.sql</code>{' '}
          is pending in Supabase. Apply the migration to persist in-app alerts.
        </div>
      )}

      {authLoading || isLoading ? (
        <div className="items-grid" aria-busy="true">
          {[1, 2].map((id) => (
            <div key={id} className="item-card skeleton-card">
              <div className="skeleton-line skeleton-short"></div>
              <div className="skeleton-line skeleton-wide"></div>
            </div>
          ))}
        </div>
      ) : !isAuthenticated ? (
        <div className="empty-state">
          <p>
            Sign in with your campus account to receive notifications about
            potential item matches, claim submissions, and recovery approvals.
          </p>
          <button type="button" className="secondary-btn" onClick={onOpenLogin}>
            Login to View Notifications
          </button>
        </div>
      ) : error ? (
        <div className="empty-state error-state">
          <p>{error}</p>
          <button type="button" className="secondary-btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : notifications.length === 0 ? (
        <div className="empty-state">
          <p>No notifications yet. Activity alerts will appear here.</p>
        </div>
      ) : (
        <div className="notification-list">
          {notifications.map((note) => (
            <article
              key={note.id}
              className={`notification-card ${
                note.is_read ? 'notification-read' : 'notification-unread'
              }`}
            >
              <div className="notification-top">
                <div className="card-badges">
                  {!note.is_read && <span className="unread-dot" aria-label="Unread" />}
                  <span className="status-chip">
                    {String(note.type || 'alert').replace(/_/g, ' ')}
                  </span>
                </div>
                <span className="item-time">{formatTimestamp(note.created_at)}</span>
              </div>

              <h3 className="notification-title">{note.title}</h3>
              <p className="notification-message">{note.message}</p>

              <div className="notification-actions">
                {note.related_item_id && (
                  <button
                    type="button"
                    className="inline-link-btn"
                    onClick={() => onInspectRelatedItem(note.related_item_id)}
                  >
                    Open Related Report
                  </button>
                )}
                {!note.is_read && (
                  <button
                    type="button"
                    className="refresh-btn"
                    onClick={() => onMarkRead(note.id)}
                  >
                    Mark Read
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
