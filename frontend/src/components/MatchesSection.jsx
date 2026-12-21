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

export function MatchesSection({
  isAuthenticated,
  authLoading,
  matches,
  isLoading,
  isRefreshing = false,
  refreshSummary = '',
  error,
  updatingMatchId,
  onRetry,
  onRefreshMatches,
  onOpenLogin,
  onViewItem,
  onUpdateMatchStatus,
}) {
  const busyLoading = isLoading || isRefreshing
  const triggerRefresh = onRefreshMatches || onRetry

  return (
    <section id="ai-matches" className="items-section">
      <div className="section-header">
        <div>
          <h2 className="section-title">AI Potential Matches</h2>
          <p className="section-subtitle">
            {authLoading
              ? 'Checking your campus session...'
              : !isAuthenticated
                ? 'Sign in to inspect potential lost & found matches.'
                : busyLoading
                  ? 'Scanning open reports for potential matches...'
                  : `${matches.length} potential ${
                      matches.length === 1 ? 'match' : 'matches'
                    } associated with your reports`}
          </p>
        </div>

        {isAuthenticated && (
          <button
            type="button"
            className="refresh-btn"
            onClick={triggerRefresh}
            disabled={busyLoading}
          >
            {isRefreshing
              ? 'Scanning & Refreshing...'
              : isLoading
                ? 'Loading...'
                : 'Refresh Matches'}
          </button>
        )}
      </div>

      {refreshSummary && !busyLoading && !error && (
        <div className="auth-alert auth-alert-info" role="status" style={{ marginBottom: '1rem' }}>
          {refreshSummary}
        </div>
      )}

      {authLoading || busyLoading ? (
        <div className="items-grid" aria-busy="true" aria-label="Loading AI matches">
          {[1, 2].map((id) => (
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
            Sign in with your campus account to view AI-suggested and
            fallback-scored matches for your lost or found items.
          </p>
          <button type="button" className="secondary-btn" onClick={onOpenLogin}>
            Login to View Matches
          </button>
        </div>
      ) : error ? (
        <div className="empty-state error-state">
          <p>{error}</p>
          <button type="button" className="secondary-btn" onClick={triggerRefresh}>
            Retry
          </button>
        </div>
      ) : matches.length === 0 ? (
        <div className="empty-state">
          <p>
            No potential matches found yet. Click{' '}
            <strong>Refresh Matches</strong> to scan your existing open reports
            against opposite-type campus listings.
          </p>
        </div>
      ) : (
        <div className="items-grid">
          {matches.map((match) => {
            const pct = Math.round(Number(match.confidence_score || 0) * 100)
            const isBusy = updatingMatchId === match.id
            const lost = match.lost_item
            const found = match.found_item
            return (
              <article key={match.id} className="item-card match-card">
                <div className="item-card-top">
                  <div className="card-badges">
                    <span className="match-score-badge">{pct}% Match</span>
                    <span className="status-chip">{match.status}</span>
                  </div>
                  <span className="item-time">{formatDate(match.created_at)}</span>
                </div>

                <div className="match-pair-grid">
                  <div className="match-pair-box">
                    <span className="match-pair-label">Lost Report</span>
                    <strong className="match-pair-title">
                      {lost?.title || 'Lost Item'}
                    </strong>
                    <span className="match-pair-meta">
                      {lost?.location || 'Campus'} · {lost?.status || 'open'}
                    </span>
                    {lost?.id && (
                      <button
                        type="button"
                        className="inline-link-btn"
                        onClick={() => onViewItem(lost)}
                      >
                        Inspect Lost Item
                      </button>
                    )}
                  </div>

                  <div className="match-pair-box">
                    <span className="match-pair-label">Found Report</span>
                    <strong className="match-pair-title">
                      {found?.title || 'Found Item'}
                    </strong>
                    <span className="match-pair-meta">
                      {found?.location || 'Campus'} · {found?.status || 'open'}
                    </span>
                    {found?.id && (
                      <button
                        type="button"
                        className="inline-link-btn"
                        onClick={() => onViewItem(found)}
                      >
                        Inspect Found Item
                      </button>
                    )}
                  </div>
                </div>

                <div className="claim-proof-box">
                  <span className="claim-proof-label">Match Explanation</span>
                  <p className="claim-proof-text">{match.reasoning}</p>
                </div>

                {match.status === 'suggested' && (
                  <div className="match-actions-row">
                    <button
                      type="button"
                      className="secondary-btn modal-secondary-btn"
                      onClick={() => onUpdateMatchStatus(match.id, 'accepted')}
                      disabled={isBusy}
                    >
                      {isBusy ? 'Updating...' : 'Accept Match'}
                    </button>
                    <button
                      type="button"
                      className="danger-outline-btn modal-secondary-btn"
                      onClick={() => onUpdateMatchStatus(match.id, 'dismissed')}
                      disabled={isBusy}
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
