import { useState } from 'react'
import { ApiError, submitItemClaim } from '../lib/api'

export function ClaimItemModal({
  item,
  currentUserId,
  onClose,
  onSuccess,
  onAuthExpired,
}) {
  const [proofMessage, setProofMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const isEligible = Boolean(
    item &&
      currentUserId &&
      item.type === 'found' &&
      item.status === 'open' &&
      item.is_owner === false
  )

  async function handleSubmit(event) {
    event.preventDefault()
    if (!isEligible || !item) return

    setErrorMessage('')
    const trimmed = proofMessage.trim()

    if (trimmed.length < 10 || trimmed.length > 1000) {
      setErrorMessage(
        'Please provide between 10 and 1000 characters describing proof of ownership.'
      )
      return
    }

    setIsSubmitting(true)

    try {
      const claim = await submitItemClaim(item.id, trimmed)
      setProofMessage('')
      onSuccess(claim, item)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        onAuthExpired('Your session expired. Please sign in again to submit a claim.')
        onClose()
        return
      }
      setErrorMessage(error.message || 'Unable to submit your claim.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="claim-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose()
        }
      }}
    >
      <div className="auth-modal report-modal">
        <div className="auth-modal-header">
          <div>
            <h2 id="claim-modal-title" className="auth-modal-title">
              Claim Found Item
            </h2>
            <p className="auth-modal-subtitle">
              {item?.title
                ? `Provide specific proof that "${item.title}" belongs to you.`
                : 'Provide proof of ownership.'}
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close claim modal"
          >
            &times;
          </button>
        </div>

        {!isEligible ? (
          <div className="auth-alert auth-alert-error" role="alert">
            Only open found items reported by another student can be claimed.
          </div>
        ) : (
          <>
            {errorMessage && (
              <div className="auth-alert auth-alert-error" role="alert">
                {errorMessage}
              </div>
            )}

            <form className="auth-form" onSubmit={handleSubmit}>
              <label className="auth-field">
                <span>Proof of Ownership</span>
                <textarea
                  rows={5}
                  value={proofMessage}
                  onChange={(event) => setProofMessage(event.target.value)}
                  placeholder="Describe unique details only the owner would know (serial digits, stickers, contents inside, lockscreen wallpaper, etc.)..."
                  maxLength={1000}
                  disabled={isSubmitting}
                  required
                />
                <span className="field-hint">
                  {proofMessage.trim().length} / 1000 characters (minimum 10)
                </span>
              </label>

              <div className="modal-actions-row">
                <button
                  type="button"
                  className="secondary-btn modal-secondary-btn"
                  onClick={onClose}
                  disabled={isSubmitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="auth-submit-btn modal-primary-btn"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Submitting claim...' : 'Submit Claim'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
