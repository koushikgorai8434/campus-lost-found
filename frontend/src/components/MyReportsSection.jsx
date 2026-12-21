import { ItemImage } from './ItemImage'

function formatDate(isoString) {
  if (!isoString) return 'Recently'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return 'Recently'
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function MyReportsSection({
  isAuthenticated,
  authLoading,
  items,
  isLoading,
  error,
  onRetry,
  onOpenLogin,
  onOpenReport,
  onViewItem,
}) {
  return (
    <section id="my-reports" className="items-section">
      <div className="section-header">
        <div>
          <h2 className="section-title">My Reports</h2>
          <p className="section-subtitle">
            {authLoading
              ? 'Checking your campus session...'
              : !isAuthenticated
                ? 'Sign in to view and manage your own lost and found reports.'
                : isLoading
                  ? 'Loading your reports...'
                  : `You have created ${items.length} ${
                      items.length === 1 ? 'report' : 'reports'
                    }`}
          </p>
        </div>

        {isAuthenticated && (
          <div className="section-header-actions">
            <button
              type="button"
              className="refresh-btn"
              onClick={onRetry}
              disabled={isLoading}
            >
              {isLoading ? 'Refreshing...' : 'Refresh'}
            </button>
            <button
              type="button"
              className="secondary-btn"
              onClick={() => onOpenReport('lost')}
            >
              + New Report
            </button>
          </div>
        )}
      </div>

      {authLoading || isLoading ? (
        <div className="items-grid" aria-busy="true" aria-label="Loading my reports">
          {[1, 2, 3].map((id) => (
            <div key={id} className="item-card skeleton-card">
              <div className="skeleton-line skeleton-short"></div>
              <div className="skeleton-line skeleton-wide"></div>
              <div className="skeleton-line"></div>
            </div>
          ))}
        </div>
      ) : !isAuthenticated ? (
        <div className="empty-state">
          <p>
            Sign in with your campus account to view, edit, close, or confirm
            recovery for your submitted items.
          </p>
          <button type="button" className="secondary-btn" onClick={onOpenLogin}>
            Login to View My Reports
          </button>
        </div>
      ) : error ? (
        <div className="empty-state error-state">
          <p>{error}</p>
          <button type="button" className="secondary-btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <p>You have not submitted any lost or found reports yet.</p>
          <button
            type="button"
            className="primary-btn"
            onClick={() => onOpenReport('lost')}
          >
            Report an Item
          </button>
        </div>
      ) : (
        <div className="items-grid">
          {items.map((item) => (
            <article key={item.id} className="item-card">
              <div className="item-card-top">
                <div className="card-badges">
                  <span
                    className={`status-badge ${
                      item.type === 'lost' ? 'badge-lost' : 'badge-found'
                    }`}
                  >
                    {item.type}
                  </span>
                  <span className="status-chip">{item.status}</span>
                </div>
                <span className="item-time">{formatDate(item.created_at)}</span>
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
                onClick={() => onViewItem(item)}
              >
                Manage &amp; Review
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
