import { useEffect, useRef, useState } from 'react'
import { ApiError, createItem } from '../lib/api'
import {
  removeItemImage,
  uploadItemImage,
  validateImageFile,
} from '../lib/storage'

const CATEGORY_SUGGESTIONS = [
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

export function ReportItemModal({
  initialType = 'lost',
  onClose,
  onSuccess,
  onAuthExpired,
}) {
  const [type, setType] = useState(initialType)
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('')
  const [location, setLocation] = useState('')
  const [description, setDescription] = useState('')
  const [occurredAt, setOccurredAt] = useState('')

  const [selectedFile, setSelectedFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [uploadStatus, setUploadStatus] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const fileInputRef = useRef(null)

  useEffect(() => {
    if (!previewUrl) return

    return () => {
      URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  function clearSelectedImage() {
    setSelectedFile(null)
    setPreviewUrl('')
    setUploadStatus('')
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  function resetForm() {
    setTitle('')
    setCategory('')
    setLocation('')
    setDescription('')
    setOccurredAt('')
    setErrorMessage('')
    clearSelectedImage()
  }

  function handleFileChange(event) {
    setErrorMessage('')
    setUploadStatus('')
    const file = event.target.files?.[0] ?? null

    if (!file) {
      setSelectedFile(null)
      setPreviewUrl('')
      return
    }

    const validation = validateImageFile(file)
    if (!validation.valid) {
      setSelectedFile(null)
      setPreviewUrl('')
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      setErrorMessage(validation.error)
      return
    }

    setSelectedFile(file)
    setPreviewUrl(URL.createObjectURL(file))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setErrorMessage('')
    setUploadStatus('')

    const trimmedTitle = title.trim()
    const trimmedCategory = category.trim()
    const trimmedLocation = location.trim()
    const trimmedDescription = description.trim()

    if (trimmedTitle.length < 3 || trimmedTitle.length > 120) {
      setErrorMessage('Title must be between 3 and 120 characters.')
      return
    }

    if (trimmedCategory.length < 2 || trimmedCategory.length > 60) {
      setErrorMessage('Category must be between 2 and 60 characters.')
      return
    }

    if (trimmedLocation.length < 2 || trimmedLocation.length > 120) {
      setErrorMessage('Location must be between 2 and 120 characters.')
      return
    }

    if (trimmedDescription.length < 10 || trimmedDescription.length > 2000) {
      setErrorMessage('Description must be between 10 and 2000 characters.')
      return
    }

    const payload = {
      type,
      title: trimmedTitle,
      category: trimmedCategory,
      location: trimmedLocation,
      description: trimmedDescription,
    }

    if (occurredAt) {
      const parsedDate = new Date(occurredAt)
      if (Number.isNaN(parsedDate.getTime())) {
        setErrorMessage('Please enter a valid date and time.')
        return
      }
      payload.occurred_at = parsedDate.toISOString()
    }

    if (selectedFile) {
      const validation = validateImageFile(selectedFile)
      if (!validation.valid) {
        setErrorMessage(validation.error)
        return
      }
    }

    setIsSubmitting(true)
    let uploadedImagePath = null

    try {
      if (selectedFile) {
        setUploadStatus('Uploading photo...')
        uploadedImagePath = await uploadItemImage(selectedFile)
        payload.image_path = uploadedImagePath
        setUploadStatus('Photo uploaded. Saving report...')
      }

      const createdItem = await createItem(payload)
      resetForm()
      onSuccess(createdItem)
    } catch (error) {
      if (uploadedImagePath) {
        await removeItemImage(uploadedImagePath)
      }

      setUploadStatus('')

      if (error instanceof ApiError && error.status === 401) {
        onAuthExpired('Your session expired. Please sign in again to submit a report.')
        onClose()
        return
      }

      setErrorMessage(error.message || 'Unable to submit report. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose()
        }
      }}
    >
      <div className="auth-modal report-modal">
        <div className="auth-modal-header">
          <div>
            <h2 id="report-modal-title" className="auth-modal-title">
              {type === 'lost' ? 'Report Lost Item' : 'Report Found Item'}
            </h2>
            <p className="auth-modal-subtitle">
              Provide clear details so campus members can identify and return this item.
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close report modal"
          >
            &times;
          </button>
        </div>

        <div className="auth-tabs" role="tablist" aria-label="Report type">
          <button
            type="button"
            role="tab"
            aria-selected={type === 'lost'}
            className={`auth-tab ${type === 'lost' ? 'auth-tab-active' : ''}`}
            onClick={() => setType('lost')}
            disabled={isSubmitting}
          >
            Lost Item
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={type === 'found'}
            className={`auth-tab ${type === 'found' ? 'auth-tab-active' : ''}`}
            onClick={() => setType('found')}
            disabled={isSubmitting}
          >
            Found Item
          </button>
        </div>

        {errorMessage && (
          <div className="auth-alert auth-alert-error" role="alert">
            {errorMessage}
          </div>
        )}

        {uploadStatus && (
          <div className="auth-alert auth-alert-info" role="status">
            {uploadStatus}
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label className="auth-field">
            <span>Item Title</span>
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={
                type === 'lost'
                  ? 'e.g. Navy Blue Hydro Flask (32 oz)'
                  : 'e.g. Silver Dorm Keychain'
              }
              disabled={isSubmitting}
              required
            />
          </label>

          <div className="form-row-two">
            <label className="auth-field">
              <span>Category</span>
              <input
                type="text"
                list="campus-item-categories"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                placeholder="e.g. Electronics"
                disabled={isSubmitting}
                required
              />
              <datalist id="campus-item-categories">
                {CATEGORY_SUGGESTIONS.map((itemCategory) => (
                  <option key={itemCategory} value={itemCategory} />
                ))}
              </datalist>
            </label>

            <label className="auth-field">
              <span>Campus Location</span>
              <input
                type="text"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="e.g. Science Library, 2nd Floor"
                disabled={isSubmitting}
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
              placeholder="Describe distinguishing marks, color, brand, or where exactly it was seen..."
              disabled={isSubmitting}
              required
            />
          </label>

          <label className="auth-field">
            <span>
              Date &amp; Time {type === 'lost' ? 'Lost' : 'Found'} (Optional)
            </span>
            <input
              type="datetime-local"
              value={occurredAt}
              onChange={(event) => setOccurredAt(event.target.value)}
              disabled={isSubmitting}
            />
          </label>

          <div className="auth-field">
            <label htmlFor="report-item-photo">
              Item Photograph (Optional &bull; JPEG, PNG, WebP up to 5 MB)
            </label>
            <input
              ref={fileInputRef}
              id="report-item-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              disabled={isSubmitting}
              className="photo-file-input"
            />

            {previewUrl && selectedFile && (
              <div className="photo-preview-card">
                <img
                  src={previewUrl}
                  alt="Selected item preview"
                  className="photo-preview-img"
                />
                <div className="photo-preview-meta">
                  <span className="photo-file-name">{selectedFile.name}</span>
                  <button
                    type="button"
                    className="secondary-btn photo-remove-btn"
                    onClick={clearSelectedImage}
                    disabled={isSubmitting}
                  >
                    Remove Selected Image
                  </button>
                </div>
              </div>
            )}
          </div>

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
              {isSubmitting
                ? selectedFile
                  ? 'Uploading & Submitting...'
                  : 'Submitting report...'
                : type === 'lost'
                  ? 'Submit Lost Report'
                  : 'Submit Found Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
