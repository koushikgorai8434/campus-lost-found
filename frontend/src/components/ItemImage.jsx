import { useEffect, useState } from 'react'
import { getSignedImageUrl, SIGNED_URL_EXPIRES_IN_SECONDS } from '../lib/storage'

export function ItemImage({ imagePath, alt, className = '', placeholderLabel = 'Photo unavailable' }) {
  const [signedUrl, setSignedUrl] = useState(null)
  const [isLoading, setIsLoading] = useState(Boolean(imagePath))
  const [hasError, setHasError] = useState(false)
  const [retriedRefresh, setRetriedRefresh] = useState(false)

  useEffect(() => {
    if (!imagePath) {
      return
    }

    let isMounted = true

    async function loadSignedUrl() {
      setIsLoading(true)
      setHasError(false)
      setRetriedRefresh(false)

      const url = await getSignedImageUrl(imagePath, SIGNED_URL_EXPIRES_IN_SECONDS)
      if (!isMounted) return

      if (!url) {
        setSignedUrl(null)
        setHasError(true)
      } else {
        setSignedUrl(url)
      }
      setIsLoading(false)
    }

    loadSignedUrl()

    return () => {
      isMounted = false
    }
  }, [imagePath])

  if (!imagePath) {
    return null
  }

  async function handleImageError() {
    if (!retriedRefresh) {
      setRetriedRefresh(true)
      const freshUrl = await getSignedImageUrl(
        imagePath,
        SIGNED_URL_EXPIRES_IN_SECONDS,
        true
      )
      if (freshUrl) {
        setSignedUrl(freshUrl)
        return
      }
    }

    setHasError(true)
  }

  if (isLoading) {
    return (
      <div
        className={`item-image-placeholder ${className}`}
        aria-label="Loading item photo"
      >
        <div className="skeleton-line item-image-skeleton"></div>
      </div>
    )
  }

  if (hasError || !signedUrl) {
    return (
      <div className={`item-image-fallback ${className}`} role="img" aria-label={placeholderLabel}>
        <span>{placeholderLabel}</span>
      </div>
    )
  }

  return (
    <img
      src={signedUrl}
      alt={alt}
      className={className}
      loading="lazy"
      onError={handleImageError}
    />
  )
}
