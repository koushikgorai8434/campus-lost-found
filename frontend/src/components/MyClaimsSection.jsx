import { ItemImage } from './ItemImage'

function formatClaimDate(isoString) {
  if (!isoString) return 'Recently'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return 'Recently'
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function MyClaimsSection({
  isAuthenticated,
  authLoading,
  claims,
  isLoading,
  error,
  onRetry,
  onOpenLogin,
  onViewItem,
  onConfirmRecovery,
  recoveringItemId = null,
}) {
  return (
    <section id="my-claims" className="items-section claims-section">
      <div className="section-header">
        <div>
          <h2 className="section-title">My Claims</h2>
          <p className="section-subtitle">
            {authLoading
              ? 'Checking your campus session...'
              : !isAuthenticated
                ? 'Sign in to track claims you have submitted.'
                : isLoading
                  ? 'Loading your submitted claims...'
                  : `You have ${claims.length} submitted ${
                      claims.length === 1 ? 'claim' : 'claims'
                    }`}
          </p>
        </div>

        {isAuthenticated && (
          <button
            type="button"
            className="refresh-btn"
            onClick={onRetry}
            disabled={isLoading}
          >
            {isLoading ? 'Refreshing...' : 'Refresh Claims'}
          </button>
        )}
      </div>

      {authLoading || isLoading ? (
        <div className="items-grid" aria-busy="true" aria-label="Loading claims">
          {[1, 2].map((skeletonId) => (
            <div key={skeletonId} className="item-card skeleton-card">
              <div className="skeleton-line skeleton-short"></div>
              <div className="skeleton-line skeleton-wide"></div>
              <div className="skeleton-line"></div>
            </div>
          ))}
        </div>
      ) : !isAuthenticated ? (
        <div className="empty-state">
          <p>
            Sign in with your campus account to view your submitted item claims
            and approval status.
          </p>
          <button type="button" className="secondary-btn" onClick={onOpenLogin}>
            Login to View My Claims
          </button>
        </div>
      ) : error ? (
        <div className="empty-state error-state">
          <p>{error}</p>
          <button type="button" className="secondary-btn" onClick={onRetry}>
            Retry Loading Claims
          </button>
        </div>
      ) : claims.length === 0 ? (
        <div className="empty-state">
          <p>
            You haven&apos;t submitted any claims yet. When you spot your lost
            belonging under Found reports, open its details to submit a claim.
          </p>
        </div>
      ) : (
        <div className="items-grid">
          {claims.map((claim) => {
            const linkedItem = claim.item
            return (
              <article key={claim.id} className="item-card">
                <div className="item-card-top">
                  <span className={`claim-badge claim-${claim.status}`}>
                    {claim.status}
                  </span>
                  <span className="item-time">
                    {formatClaimDate(claim.created_at)}
                  </span>
                </div>

                <h3 className="item-title">
                  {linkedItem?.title || 'Found Item'}
                </h3>

                {linkedItem?.image_path && (
                  <div className="card-image-wrapper">
                    <ItemImage
                      imagePath={linkedItem.image_path}
                      alt={linkedItem.title || 'Claimed item'}
                      className="card-item-image"
                    />
                  </div>
                )}

                <div className="claim-proof-box">
                  <span className="claim-proof-label">Your Proof Message</span>
                  <p className="claim-proof-text">{claim.proof_message}</p>
                </div>

                <div className="item-meta">
                  <span>
                    <strong>Location:</strong>{' '}
                    {linkedItem?.location || 'Unavailable'}
                  </span>
                  <span>
                    <strong>Item Status:</strong>{' '}
                    <span className="capitalize-text">
                      {linkedItem?.status || 'Unknown'}
                    </span>
                  </span>
                </div>

                {linkedItem?.id && (
                  <div className="card-actions-stack">
                    <button
                      type="button"
                      className="card-btn"
                      onClick={() => onViewItem(linkedItem)}
                    >
                      View Item
                    </button>
                    {claim.status === 'approved' &&
                      linkedItem.status === 'claimed' &&
                      onConfirmRecovery && (
                        <button
                          type="button"
                          className="approve-btn"
                          onClick={() => onConfirmRecovery(linkedItem.id)}
                          disabled={recoveringItemId === linkedItem.id}
                        >
                          {recoveringItemId === linkedItem.id
                            ? 'Confirming...'
                            : 'Confirm Recovery'}
                        </button>
                      )}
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
