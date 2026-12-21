import { env } from '../config/env.js'

export interface EmailPayload {
  to: string
  subject: string
  text: string
}

export interface EmailSendResult {
  sent: boolean
  status: 'sent' | 'not_configured' | 'failed'
  detail?: string
}

export async function sendEmailNotification(
  payload: EmailPayload
): Promise<EmailSendResult> {
  if (env.emailProvider === 'none' || !env.emailApiKey || !env.emailFrom) {
    return {
      sent: false,
      status: 'not_configured',
    }
  }

  if (env.emailProvider === 'resend') {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.emailApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: env.emailFrom,
          to: [payload.to],
          subject: payload.subject,
          text: payload.text,
        }),
      })

      if (!response.ok) {
        return {
          sent: false,
          status: 'failed',
          detail: `Provider responded with status ${response.status}`,
        }
      }

      return {
        sent: true,
        status: 'sent',
      }
    } catch {
      return {
        sent: false,
        status: 'failed',
        detail: 'Network error contacting email provider',
      }
    }
  }

  return {
    sent: false,
    status: 'not_configured',
  }
}
