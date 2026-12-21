import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ApiError,
  closeOpenItem,
  confirmItemRecovery,
  deleteItem,
  getItemById,
  getItemClaims,
  recomputeItemMatches,
  reportItemAbuse,
  reviewClaim,
  updateItem,
} from '../lib/api'
import {
  removeItemImage,
  uploadItemImage,
  validateImageFile,
} from '../lib/storage'
import { ItemImage } from './ItemImage'

function toDateTimeLocalValue(isoString) {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ''
  const offsetMs = date.getTimezoneOffset() * 60000
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16)
}

function formatDateTime(isoString) {
  if (!isoString) return 'Not specified'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return isoString
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export function ItemDetailModal({
  itemId,
  initialItem,
  currentUserId,
  hasPendingClaim = false,
  hasApprovedClaim = false,
  onClose,
  onUpdated,
  onDeleted,
  onOpenClaimModal,
  onClaimReviewed,
  onAuthExpired,
}) {
  const [item, setItem] = useState(initialItem)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [isEditing, setIsEditing] = useState(false)
  const [title, setTitle] = useState(initialItem?.title ?? '')
  const [category, setCategory] = useState(initialItem?.category ?? '')
  const [location, setLocation] = useState(initialItem?.location ?? '')
  const [description, setDescription] = useState(initialItem?.description ?? '')
  const [occurredAt, setOccurredAt] = useState(
    toDateTimeLocalValue(initialItem?.occurred_at)
  )

  const [replacementFile, setReplacementFile] = useState(null)
  const [replacementPreviewUrl, setReplacementPreviewUrl] = useState('')
  const [removeCurrentPhoto, setRemoveCurrentPhoto] = useState(false)
  const [uploadStatus, setUploadStatus] = useState('')
  const [actionError, setActionError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const [itemClaims, setItemClaims] = useState([])
  const [claimsLoading, setClaimsLoading] = useState(false)
  const [claimsError, setClaimsError] = useState('')
  const [confirmApproveClaimId, setConfirmApproveClaimId] = useState(null)
  const [reviewingClaimId, setReviewingClaimId] = useState(null)
  const [reviewSuccessMessage, setReviewSuccessMessage] = useState('')
  const [isLifecycleBusy, setIsLifecycleBusy] = useState(false)
  const [lifecycleMessage, setLifecycleMessage] = useState('')
  const [isMatchingBusy, setIsMatchingBusy] = useState(false)
  const [matchMessage, setMatchMessage] = useState('')
  const [showAbuseForm, setShowAbuseForm] = useState(false)
  const [abuseReason, setAbuseReason] = useState('Suspicious or inaccurate report')
  const [abuseDetails, setAbuseDetails] = useState('')
  const [isSubmittingAbuse, setIsSubmittingAbuse] = useState(false)
  const [abuseSuccess, setAbuseSuccess] = useState('')

  const fileInputRef = useRef(null)

  useEffect(() => {
    if (!replacementPreviewUrl) return

    return () => {
      URL.revokeObjectURL(replacementPreviewUrl)
    }
  }, [replacementPreviewUrl])

  const loadOwnerClaims = useCallback(
    async (targetItem) => {
      if (
        !targetItem ||
        !currentUserId ||
        !targetItem.is_owner ||
        targetItem.type !== 'found'
      ) {
        setItemClaims([])
        setClaimsError('')
        setClaimsLoading(false)
        return
      }

      setClaimsLoading(true)
      setClaimsError('')

      try {
        const claims = await getItemClaims(targetItem.id)
        setItemClaims(claims)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          onAuthExpired('Your session expired. Please sign in again.')
          onClose()
          return
        }
        setClaimsError(error.message || 'Unable to load claims for this item.')
      } finally {
        setClaimsLoading(false)
      }
    },
    [currentUserId, onAuthExpired, onClose]
  )

  useEffect(() => {
    let isMounted = true

    async function fetchDetail() {
      setIsLoading(true)
      setLoadError('')

      try {
        const freshItem = await getItemById(itemId)
        if (!isMounted) return

        setItem(freshItem)
        setTitle(freshItem.title)
        setCategory(freshItem.category)
        setLocation(freshItem.location)
        setDescription(freshItem.description)
        setOccurredAt(toDateTimeLocalValue(freshItem.occurred_at))

        if (
          currentUserId &&
          freshItem.is_owner &&
          freshItem.type === 'found'
        ) {
          await loadOwnerClaims(freshItem)
        }
      } catch (error) {
        if (!isMounted) return

        if (error instanceof ApiError && error.status === 401) {
          onAuthExpired('Your session expired. Please sign in again.')
          onClose()
          return
        }

        if (error instanceof ApiError && error.status === 404) {
          setLoadError('This item report no longer exists or is unavailable.')
          setItem(null)
          return
        }

        setLoadError(error.message || 'Unable to load item details.')
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    fetchDetail()

    return () => {
      isMounted = false
    }
  }, [itemId, currentUserId, loadOwnerClaims, onAuthExpired, onClose])

  const isOwner = Boolean(currentUserId && item?.is_owner)
  const canSubmitClaim = Boolean(
    currentUserId &&
      item &&
      item.type === 'found' &&
      item.status === 'open' &&
      !isOwner
  )
  const canConfirmRecovery = Boolean(
    currentUserId &&
      item &&
      item.status === 'claimed' &&
      (isOwner || hasApprovedClaim)
  )
  const isBusy =
    isSaving ||
    isDeleting ||
    isLifecycleBusy ||
    isMatchingBusy ||
    Boolean(reviewingClaimId)

  function clearReplacementFile() {
    setReplacementFile(null)
    setReplacementPreviewUrl('')
    setUploadStatus('')
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  function handleReplacementFileChange(event) {
    setActionError('')
    setUploadStatus('')
    const file = event.target.files?.[0] ?? null

    if (!file) {
      setReplacementFile(null)
      setReplacementPreviewUrl('')
      return
    }

    const validation = validateImageFile(file)
    if (!validation.valid) {
      setReplacementFile(null)
      setReplacementPreviewUrl('')
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      setActionError(validation.error)
      return
    }

    setRemoveCurrentPhoto(false)
    setReplacementFile(file)
    setReplacementPreviewUrl(URL.createObjectURL(file))
  }

  async function handleSaveEdit(event) {
    event.preventDefault()
    if (!item) return

    setActionError('')
    setUploadStatus('')

    const trimmedTitle = title.trim()
    const trimmedCategory = category.trim()
    const trimmedLocation = location.trim()
    const trimmedDescription = description.trim()

    if (trimmedTitle.length < 3 || trimmedTitle.length > 120) {
      setActionError('Title must be between 3 and 120 characters.')
      return
    }
    if (trimmedCategory.length < 2 || trimmedCategory.length > 60) {
      setActionError('Category must be between 2 and 60 characters.')
      return
    }
    if (trimmedLocation.length < 2 || trimmedLocation.length > 120) {
      setActionError('Location must be between 2 and 120 characters.')
      return
    }
    if (trimmedDescription.length < 10 || trimmedDescription.length > 2000) {
      setActionError('Description must be between 10 and 2000 characters.')
      return
    }

    if (replacementFile) {
      const validation = validateImageFile(replacementFile)
      if (!validation.valid) {
        setActionError(validation.error)
        return
      }
    }

    const updatePayload = {
      title: trimmedTitle,
      category: trimmedCategory,
      location: trimmedLocation,
      description: trimmedDescription,
      occurred_at: occurredAt ? new Date(occurredAt).toISOString() : null,
    }

    const previousImagePath = item.image_path
    let newlyUploadedPath = null

    setIsSaving(true)

    try {
      if (replacementFile) {
        setUploadStatus('Uploading replacement photo...')
        newlyUploadedPath = await uploadItemImage(replacementFile)
        updatePayload.image_path = newlyUploadedPath
        setUploadStatus('Photo uploaded. Updating report...')
      } else if (removeCurrentPhoto && previousImagePath) {
        updatePayload.image_path = null
      }

      const updated = await updateItem(item.id, updatePayload)

      if (
        previousImagePath &&
        (newlyUploadedPath || (removeCurrentPhoto && updated.image_path === null))
      ) {
        await removeItemImage(previousImagePath)
      }

      setItem(updated)
      setIsEditing(false)
      setRemoveCurrentPhoto(false)
      clearReplacementFile()
      onUpdated(updated)
    } catch (error) {
      if (newlyUploadedPath) {
        await removeItemImage(newlyUploadedPath)
      }
      setUploadStatus('')

      if (error instanceof ApiError && error.status === 401) {
        onAuthExpired('Your session expired. Please sign in again.')
        onClose()
        return
      }
      if (error instanceof ApiError && error.status === 404) {
        setActionError('Item not found or you do not have permission to edit it.')
        return
      }
      setActionError(error.message || 'Failed to update item.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleConfirmDelete() {
    if (!item) return

    setActionError('')
    setIsDeleting(true)

    const imagePathToRemove = item.image_path

    try {
      await deleteItem(item.id)

      let cleanupResult = { removed: true }
      if (imagePathToRemove) {
        cleanupResult = await removeItemImage(imagePathToRemove)
      }

      onDeleted(item, cleanupResult)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        onAuthExpired('Your session expired. Please sign in again.')
        onClose()
        return
      }
      if (error instanceof ApiError && error.status === 404) {
        setActionError('Item not found or you do not have permission to delete it.')
        setConfirmingDelete(false)
        return
      }
      setActionError(error.message || 'Failed to delete item.')
    } finally {
      setIsDeleting(false)
    }
  }

  async function handleReviewDecision(claimId, decision) {
    if (!item) return

    setActionError('')
    setReviewSuccessMessage('')
    setReviewingClaimId(claimId)

    try {
      const review = await reviewClaim(claimId, decision)
      setConfirmApproveClaimId(null)

      const freshItem = await getItemById(item.id)
      setItem(freshItem)
      await loadOwnerClaims(freshItem)

      setReviewSuccessMessage(
        decision === 'approved'
          ? `Claim approved! Item is now marked as ${review.item_status}.`
          : 'Claim rejected.'
      )

      onClaimReviewed?.(freshItem, review)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        onAuthExpired('Your session expired. Please sign in again.')
        onClose()
        return
      }
      setActionError(error.message || 'Unable to process claim review.')
    } finally {
      setReviewingClaimId(null)
    }
  }

  async function handleConfirmRecovery() {
    if (!item) return
    setActionError('')
    setLifecycleMessage('')
    setIsLifecycleBusy(true)

    try {
      await confirmItemRecovery(item.id)
      const freshItem = await getItemById(item.id)
      setItem(freshItem)
      setLifecycleMessage('Recovery confirmed! This item is now marked as resolved.')
      onUpdated(freshItem)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        onAuthExpired('Your session expired. Please sign in again.')
        onClose()
        return
      }
      setActionError(error.message || 'Unable to confirm item recovery.')
    } finally {
      setIsLifecycleBusy(false)
    }
  }

  async function handleCloseOpenReport() {
    if (!item) return
    setActionError('')
    setLifecycleMessage('')
    setIsLifecycleBusy(true)

    try {
      await closeOpenItem(item.id)
      const freshItem = await getItemById(item.id)
      setItem(freshItem)
      setLifecycleMessage('Report closed cleanly.')
      onUpdated(freshItem)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        onAuthExpired('Your session expired. Please sign in again.')
        onClose()
        return
      }
      setActionError(error.message || 'Unable to close this report.')
    } finally {
      setIsLifecycleBusy(false)
    }
  }

  async function handleFindMatches() {
    if (!item) return
    setActionError('')
    setMatchMessage('')
    setIsMatchingBusy(true)

    try {
      const result = await recomputeItemMatches(item.id)
      const summary = result?.summary
      const count = summary?.matchedCount ?? summary?.matchesSaved ?? 0
      const engineLabel =
        summary?.mode === 'ai_provider' ? 'AI provider' : 'deterministic fallback'
      setMatchMessage(
        count > 0
          ? `Found ${count} potential ${count === 1 ? 'match' : 'matches'} (${engineLabel}). Check the AI Matches tab to review.`
          : `Checked ${summary?.evaluatedCount ?? 0} opposite-type reports (${engineLabel}); no strong matches found yet.`
      )
    } catch (error) {
      setActionError(error.message || 'Unable to check AI matches right now.')
    } finally {
      setIsMatchingBusy(false)
    }
  }

  async function handleSubmitAbuseReport(event) {
    event.preventDefault()
    if (!item) return
    setActionError('')
    setAbuseSuccess('')
    setIsSubmittingAbuse(true)

    try {
      await reportItemAbuse(item.id, {
        reason: abuseReason.trim(),
        details: abuseDetails.trim() || undefined,
      })
      setShowAbuseForm(false)
      setAbuseDetails('')
      setAbuseSuccess('Thank you. Your concern has been logged for moderator review.')
    } catch (error) {
      setActionError(error.message || 'Unable to submit moderation flag.')
    } finally {
      setIsSubmittingAbuse(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="item-detail-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onClose()
        }
      }}
    >
      <div className="auth-modal detail-modal">
        <div className="auth-modal-header">
          <div>
            {item && (
              <div className="detail-badges">
                <span
                  className={`status-badge ${
                    item.type === 'lost' ? 'badge-lost' : 'badge-found'
                  }`}
                >
                  {item.type}
                </span>
                <span className="status-chip">{item.status}</span>
                {isOwner && <span className="owner-chip">Your Report</span>}
              </div>
            )}
            <h2 id="item-detail-title" className="auth-modal-title">
              {isEditing ? 'Edit Item Report' : item?.title || 'Item Details'}
            </h2>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close item details"
          >
            &times;
          </button>
        </div>

        {isLoading && !item ? (
          <div className="detail-loading">
            <div className="skeleton-line skeleton-wide"></div>
            <div className="skeleton-line"></div>
            <div className="skeleton-line skeleton-short"></div>
          </div>
        ) : loadError ? (
          <div className="auth-alert auth-alert-error" role="alert">
            {loadError}
          </div>
        ) : item ? (
          <>
            {isLoading && (
              <p className="detail-refresh-note">Refreshing latest details...</p>
            )}

            {actionError && (
              <div className="auth-alert auth-alert-error" role="alert">
                {actionError}
              </div>
            )}

            {uploadStatus && (
              <div className="auth-alert auth-alert-info" role="status">
                {uploadStatus}
              </div>
            )}

            {reviewSuccessMessage && (
              <div className="auth-alert auth-alert-info" role="status">
                {reviewSuccessMessage}
              </div>
            )}

            {isEditing ? (
              <form className="auth-form" onSubmit={handleSaveEdit}>
                <label className="auth-field">
                  <span>Item Title</span>
                  <input
                    type="text"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    disabled={isBusy}
                    required
                  />
                </label>

                <div className="form-row-two">
                  <label className="auth-field">
                    <span>Category</span>
                    <input
                      type="text"
                      value={category}
                      onChange={(event) => setCategory(event.target.value)}
                      disabled={isBusy}
                      required
                    />
                  </label>

                  <label className="auth-field">
                    <span>Location</span>
                    <input
                      type="text"
                      value={location}
                      onChange={(event) => setLocation(event.target.value)}
                      disabled={isBusy}
                      required
                    />
                  </label>
                </div>

                <label className="auth-field">
                  <span>Description</span>
                  <textarea
                    rows={4}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    disabled={isBusy}
                    required
                  />
                </label>

                <label className="auth-field">
                  <span>Date &amp; Time {item.type === 'lost' ? 'Lost' : 'Found'}</span>
                  <input
                    type="datetime-local"
                    value={occurredAt}
                    onChange={(event) => setOccurredAt(event.target.value)}
                    disabled={isBusy}
                  />
                </label>

                <div className="auth-field">
                  <label htmlFor="edit-item-photo">
                    {item.image_path ? 'Replace Photograph' : 'Add Photograph'}{' '}
                    (JPEG, PNG, WebP up to 5 MB)
                  </label>
                  <input
                    ref={fileInputRef}
                    id="edit-item-photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleReplacementFileChange}
                    disabled={isBusy}
                    className="photo-file-input"
                  />

                  {replacementPreviewUrl && replacementFile ? (
                    <div className="photo-preview-card">
                      <img
                        src={replacementPreviewUrl}
                        alt="New item preview"
                        className="photo-preview-img"
                      />
                      <div className="photo-preview-meta">
                        <span className="photo-file-name">
                          New: {replacementFile.name}
                        </span>
                        <button
                          type="button"
                          className="secondary-btn photo-remove-btn"
                          onClick={clearReplacementFile}
                          disabled={isBusy}
                        >
                          Cancel Replacement
                        </button>
                      </div>
                    </div>
                  ) : item.image_path && !removeCurrentPhoto ? (
                    <div className="photo-preview-card">
                      <ItemImage
                        imagePath={item.image_path}
                        alt={item.title}
                        className="photo-preview-img"
                      />
                      <div className="photo-preview-meta">
                        <span className="photo-file-name">Current attached photo</span>
                        <button
                          type="button"
                          className="danger-outline-btn photo-remove-btn"
                          onClick={() => setRemoveCurrentPhoto(true)}
                          disabled={isBusy}
                        >
                          Remove Current Photo
                        </button>
                      </div>
                    </div>
                  ) : removeCurrentPhoto ? (
                    <div className="photo-removed-notice">
                      <span>Current photo will be removed when you save.</span>
                      <button
                        type="button"
                        className="secondary-btn photo-remove-btn"
                        onClick={() => setRemoveCurrentPhoto(false)}
                        disabled={isBusy}
                      >
                        Keep Photo
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className="modal-actions-row">
                  <button
                    type="button"
                    className="secondary-btn modal-secondary-btn"
                    onClick={() => {
                      setIsEditing(false)
                      setActionError('')
                      setRemoveCurrentPhoto(false)
                      clearReplacementFile()
                      setTitle(item.title)
                      setCategory(item.category)
                      setLocation(item.location)
                      setDescription(item.description)
                      setOccurredAt(toDateTimeLocalValue(item.occurred_at))
                    }}
                    disabled={isBusy}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="auth-submit-btn modal-primary-btn"
                    disabled={isBusy}
                  >
                    {isSaving
                      ? replacementFile
                        ? 'Uploading & Saving...'
                        : 'Saving changes...'
                      : 'Save Changes'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="detail-body">
                {item.image_path && (
                  <div className="detail-image-wrapper">
                    <ItemImage
                      imagePath={item.image_path}
                      alt={item.title}
                      className="detail-item-image"
                    />
                  </div>
                )}

                <p className="detail-description">{item.description}</p>

                <dl className="detail-meta-grid">
                  <div>
                    <dt>Category</dt>
                    <dd>{item.category}</dd>
                  </div>
                  <div>
                    <dt>Location</dt>
                    <dd>{item.location}</dd>
                  </div>
                  <div>
                    <dt>Reported On</dt>
                    <dd>{formatDateTime(item.created_at)}</dd>
                  </div>
                  <div>
                    <dt>
                      {item.type === 'lost' ? 'Lost Around' : 'Found Around'}
                    </dt>
                    <dd>{formatDateTime(item.occurred_at)}</dd>
                  </div>
                </dl>

                {canSubmitClaim && (
                  <div className="claim-cta-bar">
                    {hasPendingClaim ? (
                      <div className="auth-alert auth-alert-info claim-pending-note">
                        You already have a <strong>pending</strong> claim on this
                        item. Check <strong>My Claims</strong> for updates.
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="primary-btn claim-item-btn"
                        onClick={() => onOpenClaimModal?.(item)}
                      >
                        Claim Item
                      </button>
                    )}
                  </div>
                )}

                {!isOwner && item.type === 'found' && item.status !== 'open' && (
                  <div className="auth-alert auth-alert-info">
                    This item has already been marked as{' '}
                    <strong>{item.status}</strong> and is no longer accepting
                    new claims.
                  </div>
                )}

                {isOwner && item.type === 'found' && (
                  <div className="owner-claims-panel">
                    <div className="owner-claims-header">
                      <h3>Review Claims ({itemClaims.length})</h3>
                      <button
                        type="button"
                        className="refresh-btn"
                        onClick={() => loadOwnerClaims(item)}
                        disabled={claimsLoading || isBusy}
                      >
                        {claimsLoading ? 'Loading...' : 'Refresh'}
                      </button>
                    </div>

                    {claimsLoading ? (
                      <div className="detail-loading">
                        <div className="skeleton-line skeleton-wide"></div>
                        <div className="skeleton-line skeleton-short"></div>
                      </div>
                    ) : claimsError ? (
                      <div className="auth-alert auth-alert-error" role="alert">
                        {claimsError}
                      </div>
                    ) : itemClaims.length === 0 ? (
                      <p className="owner-claims-empty">
                        No claims have been submitted for this found item yet.
                      </p>
                    ) : (
                      <div className="owner-claims-list">
                        {itemClaims.map((claim) => {
                          const isPending = claim.status === 'pending'
                          const isConfirmingThis =
                            confirmApproveClaimId === claim.id
                          const isReviewingThis = reviewingClaimId === claim.id

                          return (
                            <div key={claim.id} className="owner-claim-card">
                              <div className="item-card-top">
                                <span
                                  className={`claim-badge claim-${claim.status}`}
                                >
                                  {claim.status}
                                </span>
                                <span className="item-time">
                                  {formatDateTime(claim.created_at)}
                                </span>
                              </div>

                              <p className="claim-proof-text">
                                {claim.proof_message}
                              </p>

                              {isPending && item.status === 'open' && (
                                <>
                                  {isConfirmingThis ? (
                                    <div
                                      className="approve-confirm-box"
                                      role="alert"
                                    >
                                      <p>
                                        Approve this claim? The item will be
                                        marked as <strong>claimed</strong> and
                                        any other pending claims will be
                                        rejected.
                                      </p>
                                      <div className="owner-claim-actions">
                                        <button
                                          type="button"
                                          className="secondary-btn modal-secondary-btn"
                                          onClick={() =>
                                            setConfirmApproveClaimId(null)
                                          }
                                          disabled={isBusy}
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="button"
                                          className="approve-btn"
                                          onClick={() =>
                                            handleReviewDecision(
                                              claim.id,
                                              'approved'
                                            )
                                          }
                                          disabled={isBusy}
                                        >
                                          {isReviewingThis
                                            ? 'Approving...'
                                            : 'Confirm Approval'}
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="owner-claim-actions">
                                      <button
                                        type="button"
                                        className="approve-btn"
                                        onClick={() => {
                                          setActionError('')
                                          setConfirmApproveClaimId(claim.id)
                                        }}
                                        disabled={isBusy}
                                      >
                                        Approve
                                      </button>
                                      <button
                                        type="button"
                                        className="danger-outline-btn modal-secondary-btn"
                                        onClick={() =>
                                          handleReviewDecision(
                                            claim.id,
                                            'rejected'
                                          )
                                        }
                                        disabled={isBusy}
                                      >
                                        {isReviewingThis
                                          ? 'Rejecting...'
                                          : 'Reject'}
                                      </button>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                {confirmingDelete && isOwner && item.status === 'open' && (
                  <div className="delete-confirm-box" role="alert">
                    <p>
                      Are you sure you want to delete{' '}
                      <strong>{item.title}</strong>? This action cannot be
                      undone.
                    </p>
                    <div className="delete-confirm-actions">
                      <button
                        type="button"
                        className="secondary-btn modal-secondary-btn"
                        onClick={() => setConfirmingDelete(false)}
                        disabled={isDeleting}
                      >
                        Keep Report
                      </button>
                      <button
                        type="button"
                        className="danger-btn"
                        onClick={handleConfirmDelete}
                        disabled={isDeleting}
                      >
                        {isDeleting ? 'Deleting...' : 'Confirm Delete'}
                      </button>
                    </div>
                  </div>
                )}

                {isOwner && item.status === 'open' && !confirmingDelete && (
                  <div className="owner-actions-bar">
                    <button
                      type="button"
                      className="secondary-btn modal-secondary-btn"
                      onClick={() => {
                        setActionError('')
                        setIsEditing(true)
                      }}
                    >
                      Edit Report
                    </button>
                    <button
                      type="button"
                      className="secondary-btn modal-secondary-btn"
                      onClick={handleCloseOpenReport}
                      disabled={isBusy}
                    >
                      {isLifecycleBusy ? 'Updating...' : 'Close Report'}
                    </button>
                    <button
                      type="button"
                      className="danger-outline-btn"
                      onClick={() => {
                        setActionError('')
                        setConfirmingDelete(true)
                      }}
                    >
                      Delete Report
                    </button>
                  </div>
                )}

                {canConfirmRecovery && (
                  <div className="owner-actions-bar">
                    <button
                      type="button"
                      className="approve-btn"
                      onClick={handleConfirmRecovery}
                      disabled={isBusy}
                    >
                      {isLifecycleBusy
                        ? 'Confirming Recovery...'
                        : 'Confirm Item Recovered (Resolve)'}
                    </button>
                  </div>
                )}

                {item.status === 'open' && (
                  <div className="owner-actions-bar">
                    <button
                      type="button"
                      className="secondary-btn modal-secondary-btn"
                      onClick={handleFindMatches}
                      disabled={isBusy}
                    >
                      {isMatchingBusy ? 'Checking Matches...' : 'Find Potential Matches'}
                    </button>
                    {!isOwner && (
                      <button
                        type="button"
                        className="danger-outline-btn modal-secondary-btn"
                        onClick={() => {
                          setActionError('')
                          setShowAbuseForm((prev) => !prev)
                        }}
                      >
                        {showAbuseForm ? 'Cancel Flag' : 'Flag Suspicious Report'}
                      </button>
                    )}
                  </div>
                )}

                {lifecycleMessage && (
                  <div className="auth-alert auth-alert-success" role="status">
                    {lifecycleMessage}
                  </div>
                )}

                {matchMessage && (
                  <div className="auth-alert auth-alert-info" role="status">
                    {matchMessage}
                  </div>
                )}

                {abuseSuccess && (
                  <div className="auth-alert auth-alert-success" role="status">
                    {abuseSuccess}
                  </div>
                )}

                {showAbuseForm && !isOwner && (
                  <form className="delete-confirm-box" onSubmit={handleSubmitAbuseReport}>
                    <label className="form-label" htmlFor="abuse-reason">
                      Reason for flagging this report
                      <input
                        id="abuse-reason"
                        className="form-input"
                        type="text"
                        value={abuseReason}
                        onChange={(e) => setAbuseReason(e.target.value)}
                        minLength={3}
                        maxLength={200}
                        required
                      />
                    </label>
                    <label className="form-label" htmlFor="abuse-details">
                      Additional context (optional)
                      <textarea
                        id="abuse-details"
                        className="form-textarea"
                        rows={2}
                        value={abuseDetails}
                        onChange={(e) => setAbuseDetails(e.target.value)}
                        maxLength={1000}
                        placeholder="Describe spam, inappropriate content, or duplicate scam details..."
                      />
                    </label>
                    <div className="delete-confirm-actions">
                      <button
                        type="submit"
                        className="danger-btn"
                        disabled={isSubmittingAbuse}
                      >
                        {isSubmittingAbuse ? 'Submitting...' : 'Submit Flag'}
                      </button>
                    </div>
                  </form>
                )}

                {isOwner && item.status !== 'open' && !canConfirmRecovery && (
                  <div className="auth-alert auth-alert-info">
                    This report is marked as <strong>{item.status}</strong> and
                    can no longer be edited or deleted.
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  )
}
