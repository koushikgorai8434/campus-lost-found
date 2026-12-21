import { useEffect, useState } from 'react'
import { getAuthConfig } from '../lib/api'
import { supabase } from '../lib/supabase'

export function AuthModal({
  initialMode = 'login',
  promptMessage = '',
  onClose,
  onAuthSuccess,
}) {
  const [mode, setMode] = useState(initialMode)
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [infoMessage, setInfoMessage] = useState('')
  const [allowedDomains, setAllowedDomains] = useState([])

  useEffect(() => {
    let active = true
    getAuthConfig()
      .then((cfg) => {
        if (active && Array.isArray(cfg?.allowedEmailDomains)) {
          setAllowedDomains(cfg.allowedEmailDomains)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  function switchMode(nextMode) {
    setMode(nextMode)
    setErrorMessage('')
    setInfoMessage('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setErrorMessage('')
    setInfoMessage('')

    const trimmedEmail = email.trim()
    const trimmedName = fullName.trim()

    if (mode === 'signup' && trimmedName.length < 2) {
      setErrorMessage('Please enter your full name (at least 2 characters).')
      return
    }

    if (!trimmedEmail) {
      setErrorMessage('Please enter your email address.')
      return
    }

    if (allowedDomains.length > 0) {
      const domain = trimmedEmail.split('@').pop()?.trim().toLowerCase()
      if (!domain || !allowedDomains.includes(domain)) {
        setErrorMessage(
          `Please use a valid campus email address (${allowedDomains
            .map((d) => `@${d}`)
            .join(', ')}).`
        )
        return
      }
    }

    if (password.length < 6) {
      setErrorMessage('Password must be at least 6 characters long.')
      return
    }

    setIsSubmitting(true)

    try {
      if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            data: {
              full_name: trimmedName,
            },
          },
        })

        if (error) {
          setErrorMessage(error.message)
          return
        }

        if (data.session) {
          onAuthSuccess('Welcome! Your student account has been created and signed in.')
          onClose()
        } else {
          setInfoMessage(
            'Account created! Please check your email inbox to confirm your address before logging in.'
          )
          setPassword('')
        }
        return
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      })

      if (error) {
        setErrorMessage(error.message)
        return
      }

      if (data.session) {
        onAuthSuccess('Signed in successfully.')
        onClose()
      }
    } catch {
      setErrorMessage('Unable to complete authentication right now. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose()
        }
      }}
    >
      <div className="auth-modal">
        <div className="auth-modal-header">
          <div>
            <h2 id="auth-modal-title" className="auth-modal-title">
              {mode === 'login' ? 'Student Login' : 'Student Sign Up'}
            </h2>
            <p className="auth-modal-subtitle">
              {mode === 'login'
                ? 'Sign in to your Campus Lost & Found account.'
                : 'Create your campus account with your email and full name.'}
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close authentication modal"
          >
            &times;
          </button>
        </div>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`auth-tab ${mode === 'login' ? 'auth-tab-active' : ''}`}
            onClick={() => switchMode('login')}
            disabled={isSubmitting}
          >
            Login
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={`auth-tab ${mode === 'signup' ? 'auth-tab-active' : ''}`}
            onClick={() => switchMode('signup')}
            disabled={isSubmitting}
          >
            Sign Up
          </button>
        </div>

        {promptMessage && !errorMessage && !infoMessage && (
          <div className="auth-alert auth-alert-info" role="status">
            {promptMessage}
          </div>
        )}

        {errorMessage && (
          <div className="auth-alert auth-alert-error" role="alert">
            {errorMessage}
          </div>
        )}

        {infoMessage && (
          <div className="auth-alert auth-alert-info" role="status">
            {infoMessage}
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === 'signup' && (
            <label className="auth-field">
              <span>Full Name</span>
              <input
                type="text"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                placeholder="e.g. Priya Sharma"
                disabled={isSubmitting}
                required
              />
            </label>
          )}

          <label className="auth-field">
            <span>Email Address</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="student@campus.edu"
              disabled={isSubmitting}
              required
            />
          </label>

          <label className="auth-field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Minimum 6 characters"
              minLength={6}
              disabled={isSubmitting}
              required
            />
          </label>

          <button
            type="submit"
            className="auth-submit-btn"
            disabled={isSubmitting}
          >
            {isSubmitting
              ? mode === 'login'
                ? 'Signing in...'
                : 'Creating account...'
              : mode === 'login'
                ? 'Login'
                : 'Create Student Account'}
          </button>
        </form>
      </div>
    </div>
  )
}
