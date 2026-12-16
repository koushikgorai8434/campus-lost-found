import { useEffect, useRef, useState } from 'react'
import { ApiError, deleteItem, getItemById, updateItem } from '../lib/api'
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
  onClose,
  onUpdated,
  onDeleted,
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

  const fileInputRef = useRef(null)

  useEffect(() => {
    if (!replacementPreviewUrl) return

    return () => {
      URL.revokeObjectURL(replacementPreviewUrl)
    }
  }, [replacementPreviewUrl])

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
  }, [itemId, onAuthExpired, onClose])

  const isOwner = Boolean(currentUserId && item?.user_id === currentUserId)
  const isBusy = isSaving || isDeleting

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

                {confirmingDelete && isOwner && (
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

                {isOwner && !confirmingDelete && (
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
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  )
}
