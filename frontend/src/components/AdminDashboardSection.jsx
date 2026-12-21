import { useCallback, useEffect, useState } from 'react'
import {
  getAbuseReports,
  getAdminActivity,
  getAdminReports,
  getAdminStats,
  moderateItem,
  reconcileAdminMatches,
  reviewAbuseReport,
} from '../lib/api'

export function AdminDashboardSection({
  isAuthenticated,
  isAdmin,
  roleLoading = false,
  roleError = '',
  onRetryRoleCheck,
  onViewItem,
  onToast,
}) {
  const [stats, setStats] = useState(null)
  const [reports, setReports] = useState([])
  const [abuseReports, setAbuseReports] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [recentMatches, setRecentMatches] = useState([])
  const [webhookEvents, setWebhookEvents] = useState([])
  const [migrationPending, setMigrationPending] = useState(false)
  const [grantPending, setGrantPending] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [isReconciling, setIsReconciling] = useState(false)

  const loadAdminData = useCallback(async () => {
    if (!isAuthenticated || roleLoading || !isAdmin) return

    setIsLoading(true)
    setError('')

    try {
      const [statsRes, reportsRes, abuseRes, activityRes] = await Promise.all([
        getAdminStats(),
        getAdminReports(),
        getAbuseReports(),
        getAdminActivity(),
      ])

      setStats(statsRes?.stats || null)
      setReports(reportsRes?.reports || [])
      setAbuseReports(abuseRes?.abuseReports || [])
      setAuditLogs(activityRes?.auditLogs || [])
      setRecentMatches(activityRes?.recentMatches || [])
      setWebhookEvents(activityRes?.webhookEvents || [])
      setMigrationPending(Boolean(abuseRes?.migrationPending))
      setGrantPending(
        Boolean(
          abuseRes?.serviceRoleGrantPending ||
            activityRes?.serviceRoleGrantPending
        )
      )
    } catch (err) {
      setError(err.message || 'Unable to load admin dashboard.')
    } finally {
      setIsLoading(false)
    }
  }, [isAuthenticated, isAdmin, roleLoading])

  useEffect(() => {
    const timer = setTimeout(() => {
      loadAdminData()
    }, 0)
    return () => clearTimeout(timer)
  }, [loadAdminData])

  async function handleModerate(itemId, action) {
    setBusyId(itemId)
    setError('')
    setActionMessage('')
    try {
      await moderateItem(itemId, {
        action,
        reason:
          action === 'close'
            ? 'Closed via moderator review'
            : 'Reopened via moderator review',
      })
      setActionMessage(`Item updated (${action}).`)
      onToast?.(`Report ${action === 'close' ? 'closed' : 'reopened'} cleanly.`, 'success')
      await loadAdminData()
    } catch (err) {
      const message = err.message || 'Unable to moderate report.'
      setError(message)
      onToast?.(message, 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function handleReviewAbuse(reportId, status) {
    setBusyId(reportId)
    setError('')
    setActionMessage('')
    try {
      await reviewAbuseReport(reportId, {
        status,
        admin_notes: `Marked ${status} by administrator`,
      })
      setActionMessage(`Flag marked ${status}.`)
      onToast?.(`Abuse flag marked ${status}.`, 'success')
      await loadAdminData()
    } catch (err) {
      const message = err.message || 'Unable to update abuse report.'
      setError(message)
      onToast?.(message, 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function handleReconcileMatches() {
    setIsReconciling(true)
    setError('')
    setActionMessage('')
    try {
      const res = await reconcileAdminMatches()
      const s = res?.summary
      const engine =
        s?.mode === 'ai_provider' ? 'AI provider' : 'deterministic fallback'
      const summaryMessage = `Reconciled ${s?.itemsChecked ?? 0} open lost reports (${s?.evaluatedPairs ?? 0} pair checks via ${engine}): ${s?.matchedCount ?? 0} matches confirmed (${s?.matchesSaved ?? 0} newly saved).`
      setActionMessage(summaryMessage)
      onToast?.(summaryMessage, 'success')
      await loadAdminData()
    } catch (err) {
      const message = err.message || 'Unable to reconcile open matches.'
      setError(message)
      onToast?.(message, 'error')
    } finally {
      setIsReconciling(false)
    }
  }

  if (!isAuthenticated) {
    return (
      <section id="admin-dashboard" className="items-section">
        <div className="empty-state error-state">
          <p>Sign in with a verified administrator account to access this dashboard.</p>
        </div>
      </section>
    )
  }

  if (roleLoading) {
    return (
      <section id="admin-dashboard" className="items-section">
        <div className="empty-state">
          <p>Verifying administrator permissions...</p>
        </div>
      </section>
    )
  }

  if (roleError) {
    return (
      <section id="admin-dashboard" className="items-section">
        <div className="empty-state error-state">
          <p>{roleError}</p>
          {onRetryRoleCheck && (
            <button type="button" className="secondary-btn" onClick={onRetryRoleCheck}>
              Retry Verification
            </button>
          )}
        </div>
      </section>
    )
  }

  if (!isAdmin) {
    return (
      <section id="admin-dashboard" className="items-section">
        <div className="empty-state error-state">
          <p>Administrator privileges are required to view this dashboard.</p>
        </div>
      </section>
    )
  }

  return (
    <section id="admin-dashboard" className="items-section">
      <div className="section-header">
        <div>
          <h2 className="section-title">Admin Moderation &amp; Operations</h2>
          <p className="section-subtitle">
            Monitor platform metrics, moderate suspicious reports, and inspect
            audit trails.
          </p>
        </div>

        <div className="section-header-actions">
          <button
            type="button"
            className="secondary-btn"
            onClick={handleReconcileMatches}
            disabled={isLoading || isReconciling}
          >
            {isReconciling ? 'Reconciling Matches...' : 'Reconcile Open Matches'}
          </button>
          <button
            type="button"
            className="refresh-btn"
            onClick={loadAdminData}
            disabled={isLoading || isReconciling}
          >
            {isLoading ? 'Refreshing...' : 'Refresh Dashboard'}
          </button>
        </div>
      </div>

      {migrationPending && (
        <div className="auth-alert auth-alert-info" style={{ marginBottom: '1rem' }}>
          Apply <code>202612180005_admin_moderation_and_audit_logs.sql</code> in
          Supabase to persist abuse reports and admin audit history.
        </div>
      )}

      {grantPending && (
        <div className="auth-alert auth-alert-info" style={{ marginBottom: '1rem' }}>
          Note: Apply migration{' '}
          <code>202612180006_service_role_least_privilege_grants.sql</code> in
          Supabase SQL Editor to enable server-side moderation of{' '}
          <code>abuse_reports</code>, <code>admin_audit_logs</code>, and{' '}
          <code>webhook_events</code>. Report moderation remains active.
        </div>
      )}

      {error && (
        <div className="auth-alert auth-alert-error" role="alert">
          {error}
        </div>
      )}

      {actionMessage && (
        <div className="auth-alert auth-alert-success" role="status">
          {actionMessage}
        </div>
      )}

      {stats && (
        <div className="admin-stats-grid">
          <div className="admin-stat-card">
            <span>Total Reports</span>
            <strong>{stats.totalItems}</strong>
          </div>
          <div className="admin-stat-card">
            <span>Open Reports</span>
            <strong>{stats.openItems}</strong>
          </div>
          <div className="admin-stat-card">
            <span>Claimed / Resolved</span>
            <strong>
              {stats.claimedItems} / {stats.resolvedItems}
            </strong>
          </div>
          <div className="admin-stat-card">
            <span>AI Matches</span>
            <strong>{stats.totalMatches}</strong>
          </div>
          <div className="admin-stat-card">
            <span>Open Flags</span>
            <strong>{stats.openAbuseReports}</strong>
          </div>
        </div>
      )}

      <div className="admin-panels-grid">
        <div className="settings-card">
          <h3>Recent Reports Moderation</h3>
          {reports.length === 0 ? (
            <p className="modal-subtitle">No reports loaded.</p>
          ) : (
            <div className="admin-list">
              {reports.slice(0, 15).map((item) => (
                <div key={item.id} className="admin-list-row">
                  <div>
                    <strong>{item.title}</strong>
                    <div className="match-pair-meta">
                      {item.type} · {item.status} · {item.location}
                    </div>
                  </div>
                  <div className="admin-row-actions">
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => onViewItem(item)}
                    >
                      Inspect
                    </button>
                    {item.status === 'open' ? (
                      <button
                        type="button"
                        className="danger-outline-btn"
                        onClick={() => handleModerate(item.id, 'close')}
                        disabled={busyId === item.id}
                      >
                        Close
                      </button>
                    ) : item.status === 'closed' ? (
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => handleModerate(item.id, 'reopen')}
                        disabled={busyId === item.id}
                      >
                        Reopen
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="settings-card">
          <h3>Abuse &amp; Safety Flags</h3>
          {abuseReports.length === 0 ? (
            <p className="modal-subtitle">No abuse flags submitted.</p>
          ) : (
            <div className="admin-list">
              {abuseReports.map((flag) => (
                <div key={flag.id} className="admin-list-row">
                  <div>
                    <strong>{flag.reason}</strong>
                    <div className="match-pair-meta">
                      Status: {flag.status}
                      {flag.details ? ` — ${flag.details}` : ''}
                    </div>
                  </div>
                  {flag.status === 'open' && (
                    <div className="admin-row-actions">
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => handleReviewAbuse(flag.id, 'reviewed')}
                        disabled={busyId === flag.id}
                      >
                        Reviewed
                      </button>
                      <button
                        type="button"
                        className="approve-btn"
                        onClick={() => handleReviewAbuse(flag.id, 'action_taken')}
                        disabled={busyId === flag.id}
                      >
                        Action Taken
                      </button>
                      <button
                        type="button"
                        className="danger-outline-btn"
                        onClick={() => handleReviewAbuse(flag.id, 'dismissed')}
                        disabled={busyId === flag.id}
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="admin-panels-grid" style={{ marginTop: '1.25rem' }}>
        <div className="settings-card">
          <h3>Operational Audit Log</h3>
          {auditLogs.length === 0 ? (
            <p className="modal-subtitle">No audit log entries recorded yet.</p>
          ) : (
            <div className="admin-list">
              {auditLogs.map((entry) => (
                <div key={entry.id} className="admin-list-row">
                  <div>
                    <strong>{entry.action}</strong> ({entry.target_type})
                    <div className="match-pair-meta">
                      {new Date(entry.created_at).toLocaleString()}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="settings-card">
          <h3>Recent AI Matches &amp; Webhook Events</h3>
          {recentMatches.length === 0 && webhookEvents.length === 0 ? (
            <p className="modal-subtitle">No recent match or webhook events recorded yet.</p>
          ) : (
            <div className="admin-list">
              {recentMatches.slice(0, 8).map((match) => (
                <div key={match.id} className="admin-list-row">
                  <div>
                    <strong>
                      Match {Math.round(Number(match.confidence_score || 0) * 100)}%
                    </strong>{' '}
                    ({match.status})
                    <div className="match-pair-meta">{match.reasoning}</div>
                  </div>
                </div>
              ))}
              {webhookEvents.slice(0, 8).map((evt) => (
                <div key={evt.event_id} className="admin-list-row">
                  <div>
                    <strong>
                      Webhook {evt.source}: {evt.event_type}
                    </strong>{' '}
                    ({evt.status})
                    <div className="match-pair-meta">
                      Attempts: {evt.attempts}
                      {evt.last_error ? ` · Error: ${evt.last_error}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
