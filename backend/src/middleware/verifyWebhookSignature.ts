import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { env } from '../config/env.js'
import { supabaseAdmin } from '../config/supabase.js'

const MAX_TIMESTAMP_DRIFT_SECONDS = 300
const seenEventIds = new Set<string>()

export function computeWebhookSignature(
  secret: string,
  timestamp: string,
  rawBody: string
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex')
}

export function verifyHmacDigest(expectedHex: string, providedHex: string): boolean {
  const cleanProvided = providedHex.replace(/^sha256=/i, '').trim()
  if (cleanProvided.length !== expectedHex.length) {
    return false
  }
  const a = Buffer.from(expectedHex, 'hex')
  const b = Buffer.from(cleanProvided, 'hex')
  if (a.length === 0 || a.length !== b.length) {
    return false
  }
  return crypto.timingSafeEqual(a, b)
}

export async function verifyWebhookSignature(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!env.n8nWebhookSecret) {
    res.status(503).json({
      success: false,
      message: 'Automation webhook secret is not configured',
    })
    return
  }

  const signatureHeader = req.header('x-webhook-signature')
  const timestampHeader = req.header('x-webhook-timestamp')
  const eventId = req.header('x-webhook-event-id')?.trim()

  if (!signatureHeader || !timestampHeader || !eventId) {
    res.status(401).json({
      success: false,
      message: 'Missing required webhook authentication headers',
    })
    return
  }

  const timestampSec = Number(timestampHeader)
  if (!Number.isFinite(timestampSec)) {
    res.status(401).json({
      success: false,
      message: 'Invalid webhook timestamp',
    })
    return
  }

  const nowSec = Math.floor(Date.now() / 1000)
  if (Math.abs(nowSec - timestampSec) > MAX_TIMESTAMP_DRIFT_SECONDS) {
    res.status(401).json({
      success: false,
      message: 'Webhook timestamp expired or outside allowed drift window',
    })
    return
  }

  const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {})
  const expectedSignature = computeWebhookSignature(
    env.n8nWebhookSecret,
    timestampHeader,
    rawBody
  )

  if (!verifyHmacDigest(expectedSignature, signatureHeader)) {
    res.status(401).json({
      success: false,
      message: 'Invalid webhook signature',
    })
    return
  }

  if (seenEventIds.has(eventId)) {
    res.status(200).json({
      success: true,
      duplicate: true,
      message: 'Event already processed',
    })
    return
  }

  try {
    const { data: existingEvent, error: lookupError } = await supabaseAdmin
      .schema('public')
      .from('webhook_events')
      .select('event_id')
      .eq('event_id', eventId)
      .maybeSingle()

    if (!lookupError && existingEvent) {
      res.status(200).json({
        success: true,
        duplicate: true,
        message: 'Event already processed',
      })
      return
    }

    if (!lookupError) {
      await supabaseAdmin.schema('public').from('webhook_events').insert({
        event_id: eventId,
        source: 'n8n',
        event_type: req.path,
        status: 'processed',
      })
    }
  } catch {
    // Fallback to in-memory deduplication if webhook_events table is not migrated yet
  }

  if (seenEventIds.size > 5000) {
    seenEventIds.clear()
  }
  seenEventIds.add(eventId)

  next()
}
