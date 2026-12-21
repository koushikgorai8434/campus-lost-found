import { useEffect, useState } from 'react'
import { getProfile, updateProfile } from '../lib/api'

export function ProfileSettingsSection({
  isAuthenticated,
  currentUser,
  isAdmin,
  roleLoading = false,
  onOpenLogin,
  onProfileUpdated,
}) {
  const [fullName, setFullName] = useState(currentUser?.fullName || '')
  const [email, setEmail] = useState(currentUser?.email || '')
  const [createdAt, setCreatedAt] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    if (!isAuthenticated) return
    let active = true

    const timer = setTimeout(() => {
      if (!active) return
      setIsLoading(true)
      setError('')

      getProfile()
        .then((res) => {
          if (!active || !res?.profile) return
          setFullName(res.profile.full_name || currentUser?.fullName || '')
          setEmail(res.profile.email || currentUser?.email || '')
          setCreatedAt(res.profile.created_at || '')
        })
        .catch((err) => {
          if (!active) return
          setError(err.message || 'Unable to load profile details.')
        })
        .finally(() => {
          if (active) setIsLoading(false)
        })
    }, 0)

    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [isAuthenticated, currentUser])

  async function handleSave(event) {
    event.preventDefault()
    setError('')
    setSuccess('')

    const trimmed = fullName.trim()
    if (trimmed.length < 2) {
      setError('Full name must be at least 2 characters.')
      return
    }

    setIsSaving(true)
    try {
      const res = await updateProfile({ full_name: trimmed })
      const savedName = res?.profile?.full_name || trimmed
      setFullName(savedName)
      setSuccess('Your profile changes have been saved.')
      onProfileUpdated?.(savedName)
    } catch (err) {
      setError(err.message || 'Unable to save profile settings.')
    } finally {
      setIsSaving(false)
    }
  }

  const displayEmail = email || currentUser?.email || ''
  const displayTitleName =
    fullName.trim() || currentUser?.fullName || displayEmail || 'Campus User'
  const avatarInitial = displayTitleName.slice(0, 1).toUpperCase()
  const memberSince = createdAt
    ? new Date(createdAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : ''

  return (
    <section id="profile-settings" className="items-section profile-section">
      <div className="profile-shell">
        <div className="section-header profile-page-header">
          <div>
            <h2 className="section-title">Account Settings</h2>
            <p className="section-subtitle">
              Manage your campus account details and display name.
            </p>
          </div>
        </div>

        {!isAuthenticated ? (
          <div className="empty-state">
            <p>Sign in to view and manage your account settings.</p>
            <button type="button" className="secondary-btn" onClick={onOpenLogin}>
              Login
            </button>
          </div>
        ) : (
          <form className="profile-card" onSubmit={handleSave} noValidate>
            <div className="profile-header">
              <div className="profile-avatar" aria-hidden="true">
                {currentUser?.avatarUrl ? (
                  <img
                    src={currentUser.avatarUrl}
                    alt=""
                    className="profile-avatar-image"
                  />
                ) : (
                  <span>{avatarInitial}</span>
                )}
              </div>

              <div className="profile-identity">
                <h3 className="profile-display-name">{displayTitleName}</h3>
                <div className="profile-meta-row">
                  <span
                    className={`profile-role-badge ${
                      isAdmin
                        ? 'profile-role-badge-admin'
                        : 'profile-role-badge-student'
                    }`}
                  >
                    {roleLoading
                      ? 'Verifying role...'
                      : isAdmin
                        ? 'Administrator'
                        : 'Student'}
                  </span>
                  {memberSince && (
                    <span className="profile-member-since">
                      Member since {memberSince}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="profile-divider" />

            <div className="profile-form-section">
              <h4 className="profile-section-heading">Personal Information</h4>

              {isLoading && (
                <p className="profile-loading-note">Loading profile details...</p>
              )}

              {error && (
                <div className="auth-alert auth-alert-error" role="alert">
                  {error}
                </div>
              )}
              {success && (
                <div className="auth-alert auth-alert-success" role="status">
                  {success}
                </div>
              )}

              <div className="profile-field">
                <label className="profile-label" htmlFor="profile-email">
                  Campus Email Address
                </label>
                <input
                  id="profile-email"
                  className="profile-input profile-input-readonly"
                  type="email"
                  value={displayEmail}
                  readOnly
                  aria-readonly="true"
                  aria-describedby="profile-email-help"
                />
                <p id="profile-email-help" className="profile-help-text">
                  Your registered account email address.
                </p>
              </div>

              <div className="profile-field">
                <label className="profile-label" htmlFor="profile-full-name">
                  Full Name
                </label>
                <input
                  id="profile-full-name"
                  className="profile-input"
                  type="text"
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value)
                    if (error) setError('')
                    if (success) setSuccess('')
                  }}
                  placeholder="Enter your full name"
                  minLength={2}
                  maxLength={100}
                  required
                  disabled={isSaving}
                />
              </div>
            </div>

            <div className="profile-actions">
              <button
                type="submit"
                className="primary-btn profile-save-btn"
                disabled={isSaving || isLoading}
              >
                {isSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  )
}
