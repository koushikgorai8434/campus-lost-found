import { useCallback, useEffect, useRef, useState } from 'react'

const AUTO_DISMISS_MS = 5000
const EXIT_ANIMATION_MS = 200

function ToastItem({ toast, onDismiss }) {
  const [isExiting, setIsExiting] = useState(false)
  const [isPaused, setIsPaused] = useState(false)

  const remainingRef = useRef(toast.duration ?? AUTO_DISMISS_MS)
  const startedAtRef = useRef(null)
  const timerRef = useRef(null)
  const exitTimerRef = useRef(null)
  const containerRef = useRef(null)

  const hoveredRef = useRef(false)
  const focusedRef = useRef(false)
  const pressedRef = useRef(false)

  const triggerDismiss = useCallback(() => {
    if (exitTimerRef.current) return
    setIsExiting(true)
    exitTimerRef.current = setTimeout(() => {
      onDismiss(toast.id)
    }, EXIT_ANIMATION_MS)
  }, [onDismiss, toast.id])

  const clearScheduledTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const scheduleTimer = useCallback(() => {
    clearScheduledTimer()
    const delay = Math.max(0, remainingRef.current)
    startedAtRef.current = Date.now()
    timerRef.current = setTimeout(() => {
      triggerDismiss()
    }, delay)
  }, [clearScheduledTimer, triggerDismiss])

  useEffect(() => {
    if (isPaused || isExiting) {
      clearScheduledTimer()
      return
    }
    scheduleTimer()
    return clearScheduledTimer
  }, [isPaused, isExiting, scheduleTimer, clearScheduledTimer])

  useEffect(() => {
    return () => {
      clearScheduledTimer()
      if (exitTimerRef.current) {
        clearTimeout(exitTimerRef.current)
      }
    }
  }, [clearScheduledTimer])

  function syncPausedState() {
    if (isExiting) return
    const shouldPause =
      hoveredRef.current || focusedRef.current || pressedRef.current

    if (shouldPause) {
      if (!isPaused && startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current
        remainingRef.current = Math.max(0, remainingRef.current - elapsed)
        startedAtRef.current = null
      }
      if (!isPaused) setIsPaused(true)
    } else if (isPaused) {
      setIsPaused(false)
    }
  }

  function handleMouseEnter() {
    hoveredRef.current = true
    syncPausedState()
  }

  function handleMouseLeave() {
    hoveredRef.current = false
    pressedRef.current = false
    syncPausedState()
  }

  function handleFocusCapture() {
    focusedRef.current = true
    syncPausedState()
  }

  function handleBlurCapture(event) {
    if (
      containerRef.current &&
      event.relatedTarget &&
      containerRef.current.contains(event.relatedTarget)
    ) {
      return
    }
    focusedRef.current = false
    syncPausedState()
  }

  function handlePointerDown() {
    pressedRef.current = true
    syncPausedState()
  }

  function handlePointerEnd() {
    pressedRef.current = false
    syncPausedState()
  }

  const isUrgent = toast.type === 'error' || toast.type === 'warning'

  return (
    <div
      ref={containerRef}
      className={`toast toast-${toast.type} ${isExiting ? 'toast-exiting' : ''} ${
        isPaused ? 'toast-paused' : ''
      }`}
      role={isUrgent ? 'alert' : 'status'}
      aria-live={isUrgent ? 'assertive' : 'polite'}
      aria-atomic="true"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
    >
      <span className="toast-indicator" aria-hidden="true" />
      <div className="toast-body">
        <p className="toast-message">{toast.message}</p>
        {toast.actionLabel && toast.onAction && (
          <button
            type="button"
            className="toast-action-btn"
            onClick={() => {
              toast.onAction()
              triggerDismiss()
            }}
          >
            {toast.actionLabel}
          </button>
        )}
      </div>
      <button
        type="button"
        className="toast-close-btn"
        onClick={triggerDismiss}
        aria-label="Dismiss notification"
      >
        <span aria-hidden="true">&times;</span>
      </button>
    </div>
  )
}

export function ToastContainer({ toasts, onDismiss }) {
  if (!toasts || toasts.length === 0) return null

  return (
    <div
      className="toast-region"
      role="region"
      aria-label="Notifications"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  )
}
