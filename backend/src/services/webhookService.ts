import crypto from 'node:crypto'
import { env } from '../config/env.js'
import { supabaseAdmin } from '../config/supabase.js'
import { computeWebhookSignature } from '../middleware/verifyWebhookSignature.js'

export interface OutboundWebhookResult {
  sent: boolean
  status: 'sent' | 'not_configured' | 'failed'
  eventId: string
  attempts: number
}

async function recordWebhookAttempt(
  eventId: string,
  eventType: string,
  status: 'processed' | 'failed',
  attempts: number,
  lastError?: string
): Promise<void> {
  try {
    await supabaseAdmin
      .schema('public')
      .from('webhook_events')
      .upsert(
        {
          event_id: eventId,
          source: 'express_outbound',
          event_type: eventType,
          status,
          attempts,
          last_error: lastError ?? null,
          processed_at: new Date().toISOString(),
        },
        { onConflict: 'event_id' }
      )
  } catch {
    // Ignore if webhook_events table is not migrated yet
  }
}

export async function emitAutomationEvent(
  eventType: string,
  payload: Record<string, unknown>
): Promise<OutboundWebhookResult> {
  const eventId = crypto.randomUUID()

  if (!env.n8nWebhookUrl || !env.n8nWebhookSecret) {
    return {
      sent: false,
      status: 'not_configured',
      eventId,
      attempts: 0,
    }
  }

  const timestamp = String(Math.floor(Date.now() / 1000))
  const body = JSON.stringify({
    event_id: eventId,
    event_type: eventType,
    timestamp,
    data: payload,
  })
  const signature = computeWebhookSignature(
    env.n8nWebhookSecret,
    timestamp,
    body
  )

  const maxAttempts = 2
  let lastError = ''

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetch(env.n8nWebhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-event-id': eventId,
          'x-webhook-timestamp': timestamp,
          'x-webhook-signature': signature,
        },
        body,
        signal: AbortSignal.timeout(5000),
      })

      if (response.ok) {
        await recordWebhookAttempt(eventId, eventType, 'processed', attempt)
        return {
          sent: true,
          status: 'sent',
          eventId,
          attempts: attempt,
        }
      }

      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Request failed'
    }
  }

  console.error('Outbound n8n webhook delivery failed:', {
    eventType,
    eventId,
    lastError,
  })
  await recordWebhookAttempt(eventId, eventType, 'failed', maxAttempts, lastError)

  return {
    sent: false,
    status: 'failed',
    eventId,
    attempts: maxAttempts,
  }
}
