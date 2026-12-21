import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import sharp from 'sharp'
import { parseEnvConfig } from '../src/config/env.js'
import { supabaseAdmin } from '../src/config/supabase.js'
import { moderateItem, reviewAbuseReport } from '../src/controllers/adminController.js'
import { isAllowedCampusEmail } from '../src/middleware/requireAuth.js'
import {
  computeWebhookSignature,
  verifyHmacDigest,
} from '../src/middleware/verifyWebhookSignature.js'
import {
  abuseReportSchema,
  createItemSchema,
  listItemsQuerySchema,
} from '../src/schemas/itemSchema.js'
import { adminAbuseReviewSchema } from '../src/schemas/v1Schema.js'
import {
  detectImageTypeFromBytes,
  sanitizeAndValidateImage,
} from '../src/services/imageValidationService.js'
import {
  scoreItemPairDeterministic,
  type MatchableItem,
} from '../src/services/matchingService.js'
import { createNotificationSafe } from '../src/services/notificationService.js'

describe('Environment security validation', () => {
  const baseEnv = {
    PORT: '5000',
    CORS_ORIGIN: 'https://campus.example.edu',
    NODE_ENV: 'production',
    TRUST_PROXY: 'true',
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_demo',
    SUPABASE_SECRET_KEY: 'sb_secret_demo',
  }

  it('accepts valid HTTPS URLs in production', () => {
    const parsed = parseEnvConfig({
      ...baseEnv,
      ALLOWED_EMAIL_DOMAINS: 'Campus.EDU, Students.Campus.EDU',
      N8N_WEBHOOK_URL: 'https://n8n.campus.example.edu/webhook/test',
    })
    assert.equal(parsed.trustProxy, true)
    assert.deepEqual(parsed.allowedEmailDomains, [
      'campus.edu',
      'students.campus.edu',
    ])
  })

  it('rejects non-HTTPS SUPABASE_URL or CORS_ORIGIN in production', () => {
    assert.throws(
      () =>
        parseEnvConfig({
          ...baseEnv,
          SUPABASE_URL: 'http://project.supabase.co',
        }),
      /https:\/\//
    )

    assert.throws(
      () =>
        parseEnvConfig({
          ...baseEnv,
          CORS_ORIGIN: 'http://campus.example.edu',
        }),
      /https:\/\//
    )
  })
})

describe('Campus email domain enforcement', () => {
  it('allows any email when allowlist is empty', () => {
    assert.equal(isAllowedCampusEmail('student@gmail.com', []), true)
  })

  it('restricts access to configured domains case-insensitively', () => {
    const domains = ['university.edu', 'students.university.edu']
    assert.equal(isAllowedCampusEmail('Alice@University.EDU', domains), true)
    assert.equal(
      isAllowedCampusEmail('bob@students.university.edu', domains),
      true
    )
    assert.equal(isAllowedCampusEmail('attacker@gmail.com', domains), false)
    assert.equal(isAllowedCampusEmail('not-an-email', domains), false)
  })
})

describe('Image magic-byte detection and EXIF stripping', () => {
  it('rejects spoofed text masquerading as an image', async () => {
    const fakeJpeg = Buffer.from('<script>alert(1)</script>not-an-image')
    assert.equal(detectImageTypeFromBytes(fakeJpeg), null)

    await assert.rejects(
      () => sanitizeAndValidateImage(fakeJpeg),
      /Invalid image content/
    )
  })

  it('accepts valid JPEG and strips EXIF/GPS metadata', async () => {
    const rawWithExif = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 3,
        background: { r: 20, g: 80, b: 140 },
      },
    })
      .withMetadata({
        exif: {
          IFD0: {
            Make: 'SecretPhoneCamera',
            Software: 'HiddenDeviceInfo',
          },
        },
      })
      .jpeg()
      .toBuffer()

    const beforeMeta = await sharp(rawWithExif).metadata()
    assert.ok(beforeMeta.exif, 'Expected synthetic EXIF block before cleanup')

    assert.equal(detectImageTypeFromBytes(rawWithExif), 'jpeg')
    const cleaned = await sanitizeAndValidateImage(rawWithExif)

    assert.equal(cleaned.mimeType, 'image/jpeg')
    assert.equal(cleaned.extension, 'jpg')
    assert.equal(cleaned.width, 32)
    assert.equal(cleaned.height, 32)

    const afterMeta = await sharp(cleaned.buffer).metadata()
    assert.equal(afterMeta.exif, undefined)
  })

  it('accepts valid PNG images', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 24,
        height: 24,
        channels: 4,
        background: { r: 10, g: 120, b: 200, alpha: 1 },
      },
    })
      .png()
      .toBuffer()

    assert.equal(detectImageTypeFromBytes(pngBuffer), 'png')
    const cleaned = await sanitizeAndValidateImage(pngBuffer)
    assert.equal(cleaned.mimeType, 'image/png')
    assert.equal(cleaned.extension, 'png')
  })
})

describe('Deterministic AI fallback matching', () => {
  const now = new Date().toISOString()

  it('scores semantically close lost and found reports highly with explanations', () => {
    const lostBackpack: MatchableItem = {
      id: '11111111-1111-4111-8111-111111111111',
      user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      type: 'lost',
      status: 'open',
      title: 'Black backpack',
      description: 'Contains laptop charger and silver water bottle',
      category: 'Bags',
      location: 'Near the central library',
      occurred_at: now,
      created_at: now,
    }

    const foundBackpack: MatchableItem = {
      id: '22222222-2222-4222-8222-222222222222',
      user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      type: 'found',
      status: 'open',
      title: 'Dark backpack',
      description: 'Charger inside dark bag',
      category: 'Bags',
      location: 'Central library entrance',
      occurred_at: now,
      created_at: now,
    }

    const result = scoreItemPairDeterministic(lostBackpack, foundBackpack)
    assert.equal(result.mode, 'deterministic_fallback')
    assert.ok(
      result.confidenceScore >= 0.4,
      `Expected >= 0.4 score, got ${result.confidenceScore}`
    )
    assert.ok(result.reasoning.includes('[Deterministic Fallback]'))
    assert.ok(result.reasoning.includes('Same category (Bags)'))
  })

  it('scores unrelated items low', () => {
    const lostKeys: MatchableItem = {
      id: '33333333-3333-4333-8333-333333333333',
      user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      type: 'lost',
      status: 'open',
      title: 'Silver bicycle lock keys',
      description: 'Attached to red athletic wristband',
      category: 'Keys',
      location: 'North engineering parking deck',
      occurred_at: now,
      created_at: now,
    }

    const foundTextBook: MatchableItem = {
      id: '44444444-4444-4444-8444-444444444444',
      user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      type: 'found',
      status: 'open',
      title: 'Organic chemistry textbook',
      description: 'Hardcover third edition with highlighter notes',
      category: 'Books',
      location: 'South cafeteria mezzanine',
      occurred_at: now,
      created_at: now,
    }

    const result = scoreItemPairDeterministic(lostKeys, foundTextBook)
    assert.ok(
      result.confidenceScore < 0.3,
      `Expected < 0.3 score for unrelated items, got ${result.confidenceScore}`
    )
  })
})

describe('Webhook HMAC signature verification', () => {
  it('accepts matching signatures and rejects tampered payloads', () => {
    const secret = 'test-webhook-secret-value'
    const timestamp = '1766000000'
    const rawBody = JSON.stringify({ event_id: 'evt-1', hello: 'world' })

    const sig = computeWebhookSignature(secret, timestamp, rawBody)
    assert.equal(verifyHmacDigest(sig, sig), true)
    assert.equal(verifyHmacDigest(sig, `sha256=${sig}`), true)

    const tamperedBodySig = computeWebhookSignature(
      secret,
      timestamp,
      JSON.stringify({ event_id: 'evt-1', hello: 'tampered' })
    )
    assert.equal(verifyHmacDigest(sig, tamperedBodySig), false)
    assert.equal(verifyHmacDigest(sig, 'short'), false)
  })
})

describe('V1 schema alignment and image_path hardening', () => {
  it('accepts strict UUID/UUID.ext image paths and rejects traversal or nested paths', () => {
    const validUid = '11111111-1111-4111-8111-111111111111'
    const validFile = '22222222-2222-4222-8222-222222222222.webp'
    const baseItem = {
      type: 'lost',
      title: 'Blue water bottle',
      description: 'Steel insulated flask left in lecture hall',
      category: 'Water Bottle',
      location: 'Science Hall 101',
    }

    assert.equal(
      createItemSchema.safeParse({
        ...baseItem,
        image_path: `${validUid}/${validFile}`,
      }).success,
      true
    )

    for (const badPath of [
      `${validUid}/../${validFile}`,
      `${validUid}/nested/${validFile}`,
      `${validUid}/arbitrary.jpg`,
      `${validUid}/${validFile}.exe`,
    ]) {
      assert.equal(
        createItemSchema.safeParse({ ...baseItem, image_path: badPath }).success,
        false,
        `Expected rejection for malformed path: ${badPath}`
      )
    }
  })

  it('aligns abuse reason bounds (3..200) and lifecycle query statuses', () => {
    assert.equal(
      abuseReportSchema.safeParse({ reason: 'ok' }).success,
      false
    )
    assert.equal(
      abuseReportSchema.safeParse({ reason: 'S'.repeat(200) }).success,
      true
    )
    assert.equal(
      abuseReportSchema.safeParse({ reason: 'S'.repeat(201) }).success,
      false
    )
    assert.equal(
      adminAbuseReviewSchema.safeParse({ status: 'action_taken' }).success,
      true
    )
    assert.equal(
      adminAbuseReviewSchema.safeParse({ status: 'resolved' }).success,
      false
    )
    assert.equal(
      listItemsQuerySchema.safeParse({ status: 'closed' }).success,
      true
    )
  })
})

describe('Least-privilege service_role handlers (unit)', () => {
  it('createNotificationSafe inserts into notifications and handles 23505 deduplication', async (t) => {
    const insertedPayloads: Array<Record<string, unknown>> = []
    let callCount = 0

    t.mock.method(supabaseAdmin, 'schema', () => ({
      from: (table: string) => {
        assert.equal(table, 'notifications')
        return {
          insert: async (row: Record<string, unknown>) => {
            insertedPayloads.push(row)
            callCount += 1
            return {
              error: callCount === 2 ? { code: '23505' } : null,
            }
          },
        }
      },
    }))

    const first = await createNotificationSafe({
      userId: '11111111-1111-4111-8111-111111111111',
      type: 'claim_submitted',
      title: 'New claim received',
      message: 'A student submitted a claim.',
      eventKey: 'claim:1',
    })
    assert.equal(first.created, true)
    assert.equal(insertedPayloads.length, 1)

    const duplicate = await createNotificationSafe({
      userId: '11111111-1111-4111-8111-111111111111',
      type: 'claim_submitted',
      title: 'New claim received',
      message: 'A student submitted a claim.',
      eventKey: 'claim:1',
    })
    assert.equal(duplicate.created, false)
    assert.equal(duplicate.emailStatus, 'deduplicated')
  })

  it('moderateItem and reviewAbuseReport write audit logs using minimum table operations', async (t) => {
    const auditInserts: Array<Record<string, unknown>> = []
    const notifInserts: Array<Record<string, unknown>> = []

    t.mock.method(supabaseAdmin, 'schema', () => ({
      from: (table: string) => {
        if (table === 'items') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: '11111111-1111-4111-8111-111111111111',
                    user_id: '22222222-2222-4222-8222-222222222222',
                    title: 'Black backpack',
                    status: 'open',
                  },
                }),
              }),
            }),
            update: () => ({
              eq: () => ({
                select: () => ({
                  single: async () => ({
                    data: {
                      id: '11111111-1111-4111-8111-111111111111',
                      title: 'Black backpack',
                      status: 'closed',
                      type: 'lost',
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }
        }
        if (table === 'ai_matches') {
          return {
            update: () => ({
              or: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          }
        }
        if (table === 'admin_audit_logs') {
          return {
            insert: async (row: Record<string, unknown>) => {
              auditInserts.push(row)
              return { error: null }
            },
          }
        }
        if (table === 'notifications') {
          return {
            insert: async (row: Record<string, unknown>) => {
              notifInserts.push(row)
              return { error: null }
            },
          }
        }
        if (table === 'abuse_reports') {
          return {
            update: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: '33333333-3333-4333-8333-333333333333',
                      status: 'action_taken',
                      admin_notes: 'Closed report',
                      reviewed_at: new Date().toISOString(),
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }
        }
        throw new Error(`Unexpected table: ${table}`)
      },
    }))

    const makeRes = () => {
      const state = { status: 0, body: null as unknown }
      const res = {
        status(code: number) {
          state.status = code
          return res
        },
        json(payload: unknown) {
          state.body = payload
          return res
        },
      }
      return { res, state }
    }

    const r1 = makeRes()
    await moderateItem(
      {
        user: { id: '99999999-9999-4999-8999-999999999999', email: 'a@x.edu', fullName: 'Admin', isAdmin: true },
        params: { id: '11111111-1111-4111-8111-111111111111' },
        body: { action: 'close', reason: 'Duplicate spam post' },
      } as never,
      r1.res as never
    )
    assert.equal(r1.state.status, 200)
    assert.equal(auditInserts.length, 1)
    assert.equal(auditInserts[0].action, 'item_close')
    assert.equal(notifInserts.length, 1)

    const r2 = makeRes()
    await reviewAbuseReport(
      {
        user: { id: '99999999-9999-4999-8999-999999999999', email: 'a@x.edu', fullName: 'Admin', isAdmin: true },
        params: { id: '33333333-3333-4333-8333-333333333333' },
        body: { status: 'action_taken', admin_notes: 'Closed report' },
      } as never,
      r2.res as never
    )
    assert.equal(r2.state.status, 200)
    assert.equal(auditInserts.length, 2)
    assert.equal(auditInserts[1].action, 'review_abuse_report')
  })
})
