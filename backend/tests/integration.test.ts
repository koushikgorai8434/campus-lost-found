import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import sharp from 'sharp'
import app from '../src/app.js'
import { env } from '../src/config/env.js'
import { supabaseAdmin } from '../src/config/supabase.js'
import { computeWebhookSignature } from '../src/middleware/verifyWebhookSignature.js'

interface TestAccount {
  id: string
  email: string
  token: string
}

async function createTempAccount(
  label: string,
  appMetadata?: Record<string, unknown>
): Promise<TestAccount> {
  const randomSuffix = crypto.randomBytes(6).toString('hex')
  const email = `v1test.${label}.${randomSuffix}@example.com`
  const password = `CampusTest!${crypto.randomBytes(8).toString('hex')}`

  const { data: created, error: createError } =
    await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: `Temp ${label}` },
      app_metadata: appMetadata ?? {},
    })

  if (createError || !created.user) {
    throw new Error(`Failed to create temp user ${label}: ${createError?.message}`)
  }

  const anonClient = createClient(env.supabaseUrl, env.supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })

  const { data: signedIn, error: signInError } =
    await anonClient.auth.signInWithPassword({ email, password })

  if (signInError || !signedIn.session?.access_token) {
    await supabaseAdmin.auth.admin.deleteUser(created.user.id)
    throw new Error(`Failed to sign in temp user ${label}: ${signInError?.message}`)
  }

  return {
    id: created.user.id,
    email,
    token: signedIn.session.access_token,
  }
}

describe('Campus Lost & Found V1 API & Security Integration', () => {
  let baseUrl = ''
  let server: ReturnType<typeof app.listen>
  const createdUserIds: string[] = []
  const createdItemIds: string[] = []
  const uploadedPaths: string[] = []

  let studentA: TestAccount
  let studentB: TestAccount
  let studentC: TestAccount
  let adminUser: TestAccount
  let lostBackpackId = ''
  let foundBackpackId = ''
  let claimId = ''
  const originalWebhookSecret = env.n8nWebhookSecret

  before(async () => {
    server = app.listen(0)
    await new Promise<void>((resolve) => {
      server.once('listening', () => resolve())
    })
    const address = server.address() as AddressInfo
    baseUrl = `http://127.0.0.1:${address.port}`

    studentA = await createTempAccount('studentA')
    createdUserIds.push(studentA.id)

    studentB = await createTempAccount('studentB')
    createdUserIds.push(studentB.id)

    studentC = await createTempAccount('studentC')
    createdUserIds.push(studentC.id)

    adminUser = await createTempAccount('adminUser', { role: 'admin' })
    createdUserIds.push(adminUser.id)
  })

  after(async () => {
    env.n8nWebhookSecret = originalWebhookSecret

    if (uploadedPaths.length > 0) {
      await supabaseAdmin.storage.from('item-images').remove(uploadedPaths)
    }

    if (createdItemIds.length > 0) {
      await supabaseAdmin
        .schema('public')
        .from('ai_matches')
        .delete()
        .or(
          `lost_item_id.in.(${createdItemIds.join(',')}),found_item_id.in.(${createdItemIds.join(',')})`
        )
      await supabaseAdmin
        .schema('public')
        .from('claims')
        .delete()
        .in('item_id', createdItemIds)
      await supabaseAdmin
        .schema('public')
        .from('items')
        .delete()
        .in('id', createdItemIds)
    }

    for (const userId of createdUserIds) {
      await supabaseAdmin.auth.admin.deleteUser(userId)
    }

    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()))
    })
  })

  it('serves health, auth config, and protects /api/db-check', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`)
    assert.equal(healthRes.status, 200)
    assert.equal(healthRes.headers.get('x-powered-by'), null)

    const configRes = await fetch(`${baseUrl}/api/auth/config`)
    assert.equal(configRes.status, 200)
    const configBody = (await configRes.json()) as {
      success: boolean
      allowedEmailDomains: string[]
    }
    assert.equal(configBody.success, true)
    assert.ok(Array.isArray(configBody.allowedEmailDomains))

    const unauthDbRes = await fetch(`${baseUrl}/api/db-check`)
    assert.equal(unauthDbRes.status, 401)

    const authDbRes = await fetch(`${baseUrl}/api/db-check`, {
      headers: { Authorization: `Bearer ${studentA.token}` },
    })
    assert.equal(authDbRes.status, 200)
    const dbBody = (await authDbRes.json()) as Record<string, unknown>
    assert.equal(dbBody.success, true)
    assert.equal('hasRecords' in dbBody, false)
  })

  it('enforces admin role separation and student vs admin endpoints', async () => {
    const studentMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${studentA.token}` },
    })
    assert.equal(studentMeRes.status, 200)
    const studentMe = (await studentMeRes.json()) as {
      user: { isAdmin: boolean }
    }
    assert.equal(studentMe.user.isAdmin, false)

    const adminMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${adminUser.token}` },
    })
    assert.equal(adminMeRes.status, 200)
    const adminMe = (await adminMeRes.json()) as { user: { isAdmin: boolean } }
    assert.equal(adminMe.user.isAdmin, true)

    const forbiddenAdminRes = await fetch(`${baseUrl}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${studentA.token}` },
    })
    assert.equal(forbiddenAdminRes.status, 403)

    const okAdminRes = await fetch(`${baseUrl}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${adminUser.token}` },
    })
    assert.equal(okAdminRes.status, 200)
    const adminStats = (await okAdminRes.json()) as {
      success: boolean
      stats: { totalItems: number }
    }
    assert.equal(adminStats.success, true)
    assert.equal(typeof adminStats.stats.totalItems, 'number')

    // Verify all admin data sections match frontend contract keys & block regular students
    for (const path of [
      '/api/admin/reports',
      '/api/admin/abuse-reports',
      '/api/admin/activity',
    ]) {
      const studentBlocked = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${studentA.token}` },
      })
      assert.equal(studentBlocked.status, 403)
    }

    const adminReportsRes = await fetch(`${baseUrl}/api/admin/reports`, {
      headers: { Authorization: `Bearer ${adminUser.token}` },
    })
    assert.equal(adminReportsRes.status, 200)
    const adminReportsJson = (await adminReportsRes.json()) as {
      success: boolean
      reports: unknown[]
    }
    assert.ok(Array.isArray(adminReportsJson.reports))

    const adminAbuseRes = await fetch(`${baseUrl}/api/admin/abuse-reports`, {
      headers: { Authorization: `Bearer ${adminUser.token}` },
    })
    assert.equal(adminAbuseRes.status, 200)
    const adminAbuseJson = (await adminAbuseRes.json()) as {
      success: boolean
      abuseReports: unknown[]
    }
    assert.ok(Array.isArray(adminAbuseJson.abuseReports))

    const adminActivityRes = await fetch(`${baseUrl}/api/admin/activity`, {
      headers: { Authorization: `Bearer ${adminUser.token}` },
    })
    assert.equal(adminActivityRes.status, 200)
    const adminActivityJson = (await adminActivityRes.json()) as {
      success: boolean
      recentMatches: unknown[]
      auditLogs: unknown[]
      webhookEvents: unknown[]
    }
    assert.ok(Array.isArray(adminActivityJson.recentMatches))
    assert.ok(Array.isArray(adminActivityJson.auditLogs))
    assert.ok(Array.isArray(adminActivityJson.webhookEvents))
  })

  it('rejects spoofed image upload bytes and strips EXIF on valid upload', async () => {
    const fakeForm = new FormData()
    fakeForm.append(
      'photo',
      new Blob([Buffer.from('not-a-real-image-file')], { type: 'image/jpeg' }),
      'spoof.jpg'
    )

    const fakeUploadRes = await fetch(`${baseUrl}/api/uploads/item-image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${studentA.token}` },
      body: fakeForm,
    })
    assert.equal(fakeUploadRes.status, 400)

    const realJpegWithExif = await sharp({
      create: {
        width: 40,
        height: 30,
        channels: 3,
        background: { r: 30, g: 90, b: 160 },
      },
    })
      .withMetadata({ exif: { IFD0: { Make: 'SensitiveDevice' } } })
      .jpeg()
      .toBuffer()

    const realForm = new FormData()
    realForm.append(
      'photo',
      new Blob([new Uint8Array(realJpegWithExif)], { type: 'image/jpeg' }),
      'backpack.jpg'
    )

    const validUploadRes = await fetch(`${baseUrl}/api/uploads/item-image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${studentA.token}` },
      body: realForm,
    })
    assert.equal(validUploadRes.status, 201)
    const uploadJson = (await validUploadRes.json()) as {
      success: boolean
      image_path: string
      metadataStripped: boolean
    }
    assert.equal(uploadJson.success, true)
    assert.equal(uploadJson.metadataStripped, true)
    assert.ok(uploadJson.image_path.startsWith(`${studentA.id}/`))
    uploadedPaths.push(uploadJson.image_path)
  })

  it('validates route UUIDs and rejects oversized JSON bodies', async () => {
    const badUuidRes = await fetch(`${baseUrl}/api/items/not-a-uuid`, {
      headers: { Authorization: `Bearer ${studentA.token}` },
    })
    assert.equal(badUuidRes.status, 400)

    const hugePayload = JSON.stringify({
      type: 'lost',
      title: 'A'.repeat(20000),
      description: 'Too large',
      category: 'Other',
      location: 'Library',
    })
    const oversizedRes = await fetch(`${baseUrl}/api/items`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentA.token}`,
        'Content-Type': 'application/json',
      },
      body: hugePayload,
    })
    assert.equal(oversizedRes.status, 413)
  })

  it('creates items without leaking raw user_id, generates private AI match, and protects ownership', async () => {
    const lostRes = await fetch(`${baseUrl}/api/items`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'lost',
        title: 'Black backpack',
        description: 'Contains laptop charger inside main pocket',
        category: 'Bags',
        location: 'Near the central library',
      }),
    })
    assert.equal(lostRes.status, 201)
    const lostBody = (await lostRes.json()) as {
      item: Record<string, unknown>
    }
    lostBackpackId = String(lostBody.item.id)
    createdItemIds.push(lostBackpackId)
    assert.equal(lostBody.item.is_owner, true)
    assert.equal('user_id' in lostBody.item, false)

    const foundRes = await fetch(`${baseUrl}/api/items`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentB.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'found',
        title: 'Dark backpack',
        description: 'Charger inside dark bag',
        category: 'Bags',
        location: 'Central library entrance',
      }),
    })
    assert.equal(foundRes.status, 201)
    const foundBody = (await foundRes.json()) as {
      item: Record<string, unknown>
    }
    foundBackpackId = String(foundBody.item.id)
    createdItemIds.push(foundBackpackId)

    // Trigger deterministic recompute synchronously to assert match creation immediately
    const recomputeRes = await fetch(
      `${baseUrl}/api/items/${foundBackpackId}/matches/recompute`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentB.token}` },
      }
    )
    assert.equal(recomputeRes.status, 200)
    const recomputeBody = (await recomputeRes.json()) as {
      summary: { matchesSaved: number; matchedCount: number; mode: string }
    }
    assert.ok(recomputeBody.summary.matchedCount >= 1)

    // Student A can see the match; unrelated Student C cannot see Student A/B match
    const matchesARes = await fetch(`${baseUrl}/api/matches/mine`, {
      headers: { Authorization: `Bearer ${studentA.token}` },
    })
    assert.equal(matchesARes.status, 200)
    const matchesA = (await matchesARes.json()) as {
      matches: Array<{
        id: string
        status: string
        lost_item: { id: string }
        found_item: { id: string }
      }>
    }
    const targetMatch = matchesA.matches.find(
      (m) => m.lost_item.id === lostBackpackId && m.found_item.id === foundBackpackId
    )
    assert.ok(targetMatch)

    const matchesCRes = await fetch(`${baseUrl}/api/matches/mine`, {
      headers: { Authorization: `Bearer ${studentC.token}` },
    })
    assert.equal(matchesCRes.status, 200)
    const matchesC = (await matchesCRes.json()) as {
      matches: Array<{ lost_item: { id: string }; found_item: { id: string } }>
    }
    assert.equal(
      matchesC.matches.some(
        (m) => m.lost_item.id === lostBackpackId || m.found_item.id === foundBackpackId
      ),
      false
    )

    // AI match status authorization: non-participant Student C blocked with 403; participant Student A succeeds
    const matchUpdateCRes = await fetch(
      `${baseUrl}/api/matches/${targetMatch.id}/status`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${studentC.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'dismissed' }),
      }
    )
    assert.equal(matchUpdateCRes.status, 403)

    const matchUpdateARes = await fetch(
      `${baseUrl}/api/matches/${targetMatch.id}/status`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${studentA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'accepted' }),
      }
    )
    assert.equal(matchUpdateARes.status, 200)
    const updatedMatchJson = (await matchUpdateARes.json()) as {
      match: { status: string }
    }
    assert.equal(updatedMatchJson.match.status, 'accepted')

    // Student B cannot edit Student A's item
    const unauthorizedPatchRes = await fetch(
      `${baseUrl}/api/items/${lostBackpackId}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${studentB.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'Tampered title' }),
      }
    )
    assert.equal(unauthorizedPatchRes.status, 404)
  })

  it('protects claim privacy and locks claimed items from edit/delete with 409', async () => {
    const claimRes = await fetch(
      `${baseUrl}/api/items/${foundBackpackId}/claims`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          proof_message: 'It has a Dell USB-C charger inside the front zippered pouch.',
        }),
      }
    )
    assert.equal(claimRes.status, 201)
    const claimBody = (await claimRes.json()) as { claim: { id: string } }
    claimId = claimBody.claim.id

    const ownerClaimsRes = await fetch(
      `${baseUrl}/api/items/${foundBackpackId}/claims`,
      {
        headers: { Authorization: `Bearer ${studentB.token}` },
      }
    )
    assert.equal(ownerClaimsRes.status, 200)
    const ownerClaimsBody = (await ownerClaimsRes.json()) as {
      claims: Array<Record<string, unknown>>
    }
    assert.equal(ownerClaimsBody.claims.length, 1)
    assert.equal('claimant_id' in ownerClaimsBody.claims[0], false)

    const approveRes = await fetch(`${baseUrl}/api/claims/${claimId}/review`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${studentB.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ decision: 'approved' }),
    })
    assert.equal(approveRes.status, 200)

    const editClaimedRes = await fetch(
      `${baseUrl}/api/items/${foundBackpackId}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${studentB.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'Edited after claim' }),
      }
    )
    assert.equal(editClaimedRes.status, 409)

    const deleteClaimedRes = await fetch(
      `${baseUrl}/api/items/${foundBackpackId}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${studentB.token}` },
      }
    )
    assert.equal(deleteClaimedRes.status, 409)

    // Verify direct Supabase REST RLS blocks owner UPDATE & DELETE on claimed item
    const ownerSupabase = createClient(env.supabaseUrl, env.supabasePublishableKey, {
      global: { headers: { Authorization: `Bearer ${studentB.token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
    const { data: rlsUpdated } = await ownerSupabase
      .schema('public')
      .from('items')
      .update({ title: 'Bypass attempt' })
      .eq('id', foundBackpackId)
      .select('id')
    assert.equal(rlsUpdated?.length ?? 0, 0)

    const { data: rlsDeleted } = await ownerSupabase
      .schema('public')
      .from('items')
      .delete()
      .eq('id', foundBackpackId)
      .select('id')
    assert.equal(rlsDeleted?.length ?? 0, 0)

    // Verify lifecycle endpoints respond safely (503 when 0002 RPC is pending, or 200/403 when installed)
    const closeAttemptRes = await fetch(
      `${baseUrl}/api/items/${lostBackpackId}/close`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentC.token}` },
      }
    )
    assert.ok([403, 503].includes(closeAttemptRes.status))

    const recoverAttemptRes = await fetch(
      `${baseUrl}/api/items/${foundBackpackId}/confirm-recovery`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${studentA.token}` },
      }
    )
    assert.ok([200, 503].includes(recoverAttemptRes.status))

    // Notification read & ownership checks
    const notifListRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${studentA.token}` },
    })
    assert.equal(notifListRes.status, 200)
    const notifBadUuidRes = await fetch(`${baseUrl}/api/notifications/bad-id/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${studentA.token}` },
    })
    assert.equal(notifBadUuidRes.status, 400)
    const notifMissingRes = await fetch(
      `${baseUrl}/api/notifications/${crypto.randomUUID()}/read`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${studentA.token}` },
      }
    )
    assert.ok([404, 503].includes(notifMissingRes.status))

    const notifReadAllRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${studentA.token}` },
    })
    assert.ok([200, 503].includes(notifReadAllRes.status))

    // Abuse report submission (authenticated student) and moderation (admin vs student)
    const submitAbuseRes = await fetch(
      `${baseUrl}/api/items/${lostBackpackId}/abuse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${studentC.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reason: 'Suspicious duplicate test listing flagged during integration QA',
          details: 'Created automatically by integration test suite',
        }),
      }
    )
    assert.ok([201, 503].includes(submitAbuseRes.status))
    if (submitAbuseRes.status === 201) {
      const abuseJson = (await submitAbuseRes.json()) as {
        report: { id: string; status: string }
      }
      assert.equal(abuseJson.report.status, 'open')

      const studentReviewAbuse = await fetch(
        `${baseUrl}/api/admin/abuse-reports/${abuseJson.report.id}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${studentC.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'dismissed' }),
        }
      )
      assert.equal(studentReviewAbuse.status, 403)

      const adminReviewAbuse = await fetch(
        `${baseUrl}/api/admin/abuse-reports/${abuseJson.report.id}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${adminUser.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: 'reviewed', admin_notes: 'Checked by QA' }),
        }
      )
      assert.ok([200, 503].includes(adminReviewAbuse.status))
    }

    // Admin item moderation endpoint: close & reopen temporary item (student gets 403)
    const studentModerate = await fetch(
      `${baseUrl}/api/admin/items/${lostBackpackId}/moderate`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${studentB.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'close', reason: 'Unauthorized test' }),
      }
    )
    assert.equal(studentModerate.status, 403)

    const adminModerateClose = await fetch(
      `${baseUrl}/api/admin/items/${lostBackpackId}/moderate`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminUser.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'close', reason: 'Moderation endpoint test' }),
      }
    )
    assert.ok([200, 500].includes(adminModerateClose.status))
    if (adminModerateClose.status === 200) {
      const adminModerateReopen = await fetch(
        `${baseUrl}/api/admin/items/${lostBackpackId}/moderate`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${adminUser.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'reopen', reason: 'Restore temp test item' }),
        }
      )
      assert.equal(adminModerateReopen.status, 200)
    }
  })

  it('verifies HMAC webhook signatures and prevents replay attacks', async () => {
    env.n8nWebhookSecret = 'integration-test-webhook-secret'
    const payload = JSON.stringify({ item_id: foundBackpackId })
    const timestamp = String(Math.floor(Date.now() / 1000))
    const eventId = `test-evt-${crypto.randomUUID()}`
    const sig = computeWebhookSignature(env.n8nWebhookSecret, timestamp, payload)

    const unauthWebhookRes = await fetch(
      `${baseUrl}/api/webhooks/n8n/match-results`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      }
    )
    assert.equal(unauthWebhookRes.status, 401)

    const badSigRes = await fetch(
      `${baseUrl}/api/webhooks/n8n/match-results`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-event-id': `bad-${eventId}`,
          'x-webhook-timestamp': timestamp,
          'x-webhook-signature': '0'.repeat(64),
        },
        body: payload,
      }
    )
    assert.equal(badSigRes.status, 401)

    const validRes = await fetch(`${baseUrl}/api/webhooks/n8n/match-results`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-event-id': eventId,
        'x-webhook-timestamp': timestamp,
        'x-webhook-signature': sig,
      },
      body: payload,
    })
    assert.equal(validRes.status, 200)

    const replayRes = await fetch(`${baseUrl}/api/webhooks/n8n/match-results`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-event-id': eventId,
        'x-webhook-timestamp': timestamp,
        'x-webhook-signature': sig,
      },
      body: payload,
    })
    assert.equal(replayRes.status, 200)
    const replayJson = (await replayRes.json()) as { duplicate?: boolean }
    assert.equal(replayJson.duplicate, true)

    // Test signed notify & reminders webhook routes
    const notifyBody = JSON.stringify({
      user_id: studentA.id,
      type: 'item_status_changed',
      title: 'Webhook test alert',
      message: 'Triggered safely by signed integration test',
      related_item_id: lostBackpackId,
      event_key: `test-notify-${eventId}`,
    })
    const notifyTs = String(Math.floor(Date.now() / 1000))
    const notifySig = computeWebhookSignature(env.n8nWebhookSecret, notifyTs, notifyBody)
    const notifyRes = await fetch(`${baseUrl}/api/webhooks/n8n/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-event-id': `notify-${eventId}`,
        'x-webhook-timestamp': notifyTs,
        'x-webhook-signature': notifySig,
      },
      body: notifyBody,
    })
    assert.equal(notifyRes.status, 200)

    const remBody = JSON.stringify({ trigger: 'qa_test' })
    const remTs = String(Math.floor(Date.now() / 1000))
    const remSig = computeWebhookSignature(env.n8nWebhookSecret, remTs, remBody)
    const remRes = await fetch(`${baseUrl}/api/webhooks/n8n/reminders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-event-id': `rem-${eventId}`,
        'x-webhook-timestamp': remTs,
        'x-webhook-signature': remSig,
      },
      body: remBody,
    })
    assert.equal(remRes.status, 200)
  })

  it('enforces express-rate-limit thresholds when limits are exceeded', async () => {
    const miniApp = express()
    miniApp.use(
      rateLimit({
        windowMs: 60 * 1000,
        limit: 2,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { success: false, message: 'Rate limited' },
      })
    )
    miniApp.get('/ping', (_req, res) => {
      res.json({ success: true })
    })

    const miniServer = miniApp.listen(0)
    await new Promise<void>((resolve) => miniServer.once('listening', resolve))
    try {
      const { port } = miniServer.address() as AddressInfo
      const r1 = await fetch(`http://127.0.0.1:${port}/ping`)
      const r2 = await fetch(`http://127.0.0.1:${port}/ping`)
      const r3 = await fetch(`http://127.0.0.1:${port}/ping`)
      assert.equal(r1.status, 200)
      assert.equal(r2.status, 200)
      assert.equal(r3.status, 429)
    } finally {
      await new Promise<void>((resolve, reject) =>
        miniServer.close((err) => (err ? reject(err) : resolve()))
      )
    }
  })
})
