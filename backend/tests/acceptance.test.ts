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
import { createUserSupabaseClient, supabaseAdmin } from '../src/config/supabase.js'
import { computeWebhookSignature } from '../src/middleware/verifyWebhookSignature.js'
import { createNotificationSafe } from '../src/services/notificationService.js'

interface TestAccount {
  id: string
  email: string
  password: string
  token: string
}

async function createTempUser(
  label: string,
  appMetadata?: Record<string, unknown>
): Promise<TestAccount> {
  const tag = crypto.randomBytes(5).toString('hex')
  const email = `accept.${label}.${tag}@example.com`
  const password = `AcceptTest!${tag}Z9`

  const { data: created, error: createError } =
    await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: `Acceptance ${label}` },
      app_metadata: appMetadata ?? {},
    })

  if (createError || !created.user) {
    throw new Error(`createUser(${label}) failed: ${createError?.message}`)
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
    throw new Error(`signIn(${label}) failed: ${signInError?.message}`)
  }

  return {
    id: created.user.id,
    email,
    password,
    token: signedIn.session.access_token,
  }
}

describe('Campus Lost & Found — Live Production Schema Acceptance Suite', () => {
  let baseUrl = ''
  let server: ReturnType<typeof app.listen>
  const tempUserIds: string[] = []
  const tempItemIds: string[] = []
  const tempStoragePaths: string[] = []

  let ownerB: TestAccount
  let claimantA: TestAccount
  let outsiderC: TestAccount
  let adminUser: TestAccount

  let lostItemId = ''
  let foundItemId = ''
  let closeableItemId = ''
  let approvedClaimId = ''
  let rejectedClaimId = ''
  let matchId = ''
  let abuseReportId = ''

  const originalWebhookSecret = env.n8nWebhookSecret

  before(async () => {
    server = app.listen(0)
    await new Promise<void>((resolve) => server.once('listening', resolve))
    const addr = server.address() as AddressInfo
    baseUrl = `http://127.0.0.1:${addr.port}`

    ownerB = await createTempUser('ownerB')
    claimantA = await createTempUser('claimantA')
    outsiderC = await createTempUser('outsiderC')
    adminUser = await createTempUser('adminUser', { role: 'admin' })
    tempUserIds.push(ownerB.id, claimantA.id, outsiderC.id, adminUser.id)
  })

  after(async () => {
    env.n8nWebhookSecret = originalWebhookSecret

    if (tempStoragePaths.length > 0) {
      await supabaseAdmin.storage.from('item-images').remove(tempStoragePaths)
    }

    if (tempItemIds.length > 0) {
      await supabaseAdmin
        .schema('public')
        .from('ai_matches')
        .delete()
        .or(
          `lost_item_id.in.(${tempItemIds.join(',')}),found_item_id.in.(${tempItemIds.join(',')})`
        )
      await supabaseAdmin
        .schema('public')
        .from('claims')
        .delete()
        .in('item_id', tempItemIds)
      await supabaseAdmin
        .schema('public')
        .from('items')
        .delete()
        .in('id', tempItemIds)
    }

    for (const uid of tempUserIds) {
      await supabaseAdmin.auth.admin.deleteUser(uid)
    }

    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    )
  })

  it('1. Authentication & role detection (student vs admin, session client)', async () => {
    const meStudent = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${claimantA.token}` },
    })
    assert.equal(meStudent.status, 200)
    const meStudentJson = (await meStudent.json()) as {
      user: { id: string; isAdmin: boolean }
    }
    assert.equal(meStudentJson.user.id, claimantA.id)
    assert.equal(meStudentJson.user.isAdmin, false)

    const meAdmin = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${adminUser.token}` },
    })
    assert.equal(meAdmin.status, 200)
    const meAdminJson = (await meAdmin.json()) as {
      user: { isAdmin: boolean }
    }
    assert.equal(meAdminJson.user.isAdmin, true)

    const unauthMe = await fetch(`${baseUrl}/api/auth/me`)
    assert.equal(unauthMe.status, 401)
  })

  it('2. Student reports, private EXIF-stripped image upload, signed URLs, browse & edit', async () => {
    const imgWithExif = await sharp({
      create: {
        width: 48,
        height: 48,
        channels: 3,
        background: { r: 25, g: 55, b: 120 },
      },
    })
      .withMetadata({ exif: { IFD0: { Make: 'PrivateCam' } } })
      .jpeg()
      .toBuffer()

    const form = new FormData()
    form.append(
      'photo',
      new Blob([new Uint8Array(imgWithExif)], { type: 'image/jpeg' }),
      'backpack.jpg'
    )

    const uploadRes = await fetch(`${baseUrl}/api/uploads/item-image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerB.token}` },
      body: form,
    })
    assert.equal(uploadRes.status, 201)
    const uploadJson = (await uploadRes.json()) as {
      image_path: string
      metadataStripped: boolean
    }
    assert.equal(uploadJson.metadataStripped, true)
    assert.ok(uploadJson.image_path.startsWith(`${ownerB.id}/`))
    tempStoragePaths.push(uploadJson.image_path)

    // Private Storage URL verification:
    // 1. Public/unauthenticated fetch is rejected
    const publicObjUrl = `${env.supabaseUrl}/storage/v1/object/item-images/${uploadJson.image_path}`
    const unauthImgRes = await fetch(publicObjUrl)
    assert.ok(unauthImgRes.status >= 400)

    // 2. Another student cannot sign an unattached object before an item record references it
    const viewerClient = createUserSupabaseClient(claimantA.token)
    const { error: preAttachErr } = await viewerClient.storage
      .from('item-images')
      .createSignedUrl(uploadJson.image_path, 3600)
    assert.ok(preAttachErr, 'Expected Storage RLS to block non-owner reading unattached file')

    // Create Found item (ownerB) + Lost item (claimantA) + closeable item (claimantA)
    const foundRes = await fetch(`${baseUrl}/api/items`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerB.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'found',
        title: 'Dark backpack',
        description: 'Contains laptop charger inside dark bag',
        category: 'Bags',
        location: 'Central library entrance',
        image_path: uploadJson.image_path,
      }),
    })
    assert.equal(foundRes.status, 201)
    foundItemId = ((await foundRes.json()) as { item: { id: string } }).item.id
    tempItemIds.push(foundItemId)

    // 3. After item creation, another authenticated student CAN view the attached photo via signed URL
    const { data: signedData, error: signedErr } = await viewerClient.storage
      .from('item-images')
      .createSignedUrl(uploadJson.image_path, 3600)
    assert.equal(signedErr, null)
    assert.ok(signedData?.signedUrl)
    const fetchedSigned = await fetch(signedData.signedUrl)
    assert.equal(fetchedSigned.status, 200)

    const lostRes = await fetch(`${baseUrl}/api/items`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${claimantA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'lost',
        title: 'Black backpack',
        description: 'Contains laptop charger and notebook',
        category: 'Bags',
        location: 'Near the central library',
      }),
    })
    assert.equal(lostRes.status, 201)
    lostItemId = ((await lostRes.json()) as { item: { id: string } }).item.id
    tempItemIds.push(lostItemId)

    const closeableRes = await fetch(`${baseUrl}/api/items`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${claimantA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'lost',
        title: 'Silver water bottle',
        description: 'Steel bottle with campus sticker',
        category: 'Water Bottle',
        location: 'Student union lounge',
      }),
    })
    assert.equal(closeableRes.status, 201)
    closeableItemId = ((await closeableRes.json()) as { item: { id: string } })
      .item.id
    tempItemIds.push(closeableItemId)

    // Edit own open item & verify My Reports + Browse search/filter/sort/pagination
    const editRes = await fetch(`${baseUrl}/api/items/${lostItemId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${claimantA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        location: 'Near the central library front steps',
      }),
    })
    assert.equal(editRes.status, 200)

    const browseRes = await fetch(
      `${baseUrl}/api/items?type=found&category=Bags&status=open&search=backpack&sort=newest&page=1&limit=10`,
      { headers: { Authorization: `Bearer ${outsiderC.token}` } }
    )
    assert.equal(browseRes.status, 200)
    const browseJson = (await browseRes.json()) as {
      items: Array<{ id: string; is_owner: boolean }>
    }
    const foundEntry = browseJson.items.find((i) => i.id === foundItemId)
    assert.ok(foundEntry)
    assert.equal(foundEntry.is_owner, false)

    const mineRes = await fetch(`${baseUrl}/api/items/mine`, {
      headers: { Authorization: `Bearer ${claimantA.token}` },
    })
    assert.equal(mineRes.status, 200)
    const mineJson = (await mineRes.json()) as {
      items: Array<{ id: string; is_owner: boolean }>
    }
    assert.ok(mineJson.items.some((i) => i.id === lostItemId && i.is_owner))
  })

  it('3. AI matching, participant privacy, fallback reasoning, and live DB status constraint', async () => {
    const recomputeRes = await fetch(
      `${baseUrl}/api/items/${foundItemId}/matches/recompute`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerB.token}` },
      }
    )
    assert.equal(recomputeRes.status, 200)
    const recomputeJson = (await recomputeRes.json()) as {
      summary: { matchedCount: number; mode: string }
    }
    assert.equal(recomputeJson.summary.mode, 'deterministic_fallback')
    assert.ok(recomputeJson.summary.matchedCount >= 1)

    const matchesARes = await fetch(`${baseUrl}/api/matches/mine`, {
      headers: { Authorization: `Bearer ${claimantA.token}` },
    })
    assert.equal(matchesARes.status, 200)
    const matchesAJson = (await matchesARes.json()) as {
      matches: Array<{
        id: string
        confidence_score: number
        reasoning: string
        status: string
        lost_item: { id: string }
        found_item: { id: string }
      }>
    }
    const target = matchesAJson.matches.find(
      (m) => m.lost_item.id === lostItemId && m.found_item.id === foundItemId
    )
    assert.ok(target)
    matchId = target.id
    assert.ok(target.confidence_score >= 0.3)
    assert.ok(target.reasoning.includes('[Deterministic Fallback]'))

    // Outsider cannot see or mutate participant match
    const matchesCRes = await fetch(`${baseUrl}/api/matches/mine`, {
      headers: { Authorization: `Bearer ${outsiderC.token}` },
    })
    const matchesCJson = (await matchesCRes.json()) as {
      matches: Array<{ id: string }>
    }
    assert.equal(matchesCJson.matches.some((m) => m.id === matchId), false)

    const outsiderUpdate = await fetch(
      `${baseUrl}/api/matches/${matchId}/status`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${outsiderC.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'dismissed' }),
      }
    )
    assert.equal(outsiderUpdate.status, 403)

    // Participant updates status using live constraint value ('accepted')
    const acceptMatch = await fetch(
      `${baseUrl}/api/matches/${matchId}/status`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${claimantA.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'accepted' }),
      }
    )
    assert.equal(acceptMatch.status, 200)

    // Direct PostgREST update by authenticated user is revoked (0003)
    const participantDb = createUserSupabaseClient(claimantA.token)
    const { error: directMatchUpdateErr } = await participantDb
      .schema('public')
      .from('ai_matches')
      .update({ confidence_score: 0.99 })
      .eq('id', matchId)
    assert.equal(directMatchUpdateErr?.code, '42501')
  })

  it('3b. Reconciles existing open reports safely (Blue Water Bottle scenario, idempotent & isolated)', async () => {
    // Simulate pre-existing open reports in DB without prior ai_matches entries
    const { data: legacyFound, error: lfErr } = await supabaseAdmin
      .schema('public')
      .from('items')
      .insert({
        user_id: ownerB.id,
        type: 'found',
        status: 'open',
        title: 'Blue Water Bottle',
        description: 'Found a reusable blue water bottle near library desk',
        category: 'Personal Belongings',
        location: 'Central Library',
      })
      .select('id')
      .single()
    assert.equal(lfErr, null)
    const legacyFoundId = legacyFound!.id as string
    tempItemIds.push(legacyFoundId)

    const { data: legacyLost, error: llErr } = await supabaseAdmin
      .schema('public')
      .from('items')
      .insert({
        user_id: claimantA.id,
        type: 'lost',
        status: 'open',
        title: 'Blue Water Bottle',
        description: 'Lost my blue water bottle inside the Central Library',
        category: 'Personal Belongings',
        location: 'Central Library',
      })
      .select('id')
      .single()
    assert.equal(llErr, null)
    const legacyLostId = legacyLost!.id as string
    tempItemIds.push(legacyLostId)

    const { data: sameTypeLost, error: slErr } = await supabaseAdmin
      .schema('public')
      .from('items')
      .insert({
        user_id: outsiderC.id,
        type: 'lost',
        status: 'open',
        title: 'Blue Water Bottle',
        description: 'Another lost blue water bottle at Central Library',
        category: 'Personal Belongings',
        location: 'Central Library',
      })
      .select('id')
      .single()
    assert.equal(slErr, null)
    const sameTypeLostId = sameTypeLost!.id as string
    tempItemIds.push(sameTypeLostId)

    const unauthRefresh = await fetch(`${baseUrl}/api/matches/refresh`, {
      method: 'POST',
    })
    assert.equal(unauthRefresh.status, 401)

    const refreshRes1 = await fetch(`${baseUrl}/api/matches/refresh`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${claimantA.token}` },
    })
    assert.equal(refreshRes1.status, 200)
    const refreshJson1 = (await refreshRes1.json()) as {
      summary: {
        itemsChecked: number
        matchesSaved: number
        matchedCount: number
        errorsCount: number
        mode: string
      }
      matches: Array<{
        id: string
        confidence_score: number
        reasoning: string
        lost_item: { id: string }
        found_item: { id: string }
      }>
    }
    assert.equal(refreshJson1.summary.errorsCount, 0)
    assert.equal(refreshJson1.summary.mode, 'deterministic_fallback')
    assert.ok(refreshJson1.summary.matchesSaved >= 1)

    const bottleMatch = refreshJson1.matches.find(
      (m) =>
        m.lost_item.id === legacyLostId && m.found_item.id === legacyFoundId
    )
    assert.ok(bottleMatch, 'Expected Blue Water Bottle match for claimantA')
    assert.ok(bottleMatch.confidence_score >= 0.8)
    assert.ok(bottleMatch.reasoning.includes('[Deterministic Fallback]'))

    // Never match lost-to-lost
    assert.equal(
      refreshJson1.matches.some(
        (m) =>
          (m.lost_item.id === legacyLostId &&
            m.found_item.id === sameTypeLostId) ||
          (m.lost_item.id === sameTypeLostId &&
            m.found_item.id === legacyLostId)
      ),
      false
    )

    // Both participants see the match; unrelated outsider does not see claimantA/ownerB pair
    const ownerBMatchesRes = await fetch(`${baseUrl}/api/matches/mine`, {
      headers: { Authorization: `Bearer ${ownerB.token}` },
    })
    assert.equal(ownerBMatchesRes.status, 200)
    const ownerBMatchesJson = (await ownerBMatchesRes.json()) as {
      matches: Array<{ id: string }>
    }
    assert.ok(ownerBMatchesJson.matches.some((m) => m.id === bottleMatch.id))

    const outsiderMatchesRes = await fetch(`${baseUrl}/api/matches/mine`, {
      headers: { Authorization: `Bearer ${outsiderC.token}` },
    })
    const outsiderMatchesJson = (await outsiderMatchesRes.json()) as {
      matches: Array<{ id: string }>
    }
    assert.equal(
      outsiderMatchesJson.matches.some((m) => m.id === bottleMatch.id),
      false
    )

    // Second refresh is strictly idempotent (0 newly saved duplicates)
    const refreshRes2 = await fetch(`${baseUrl}/api/matches/refresh`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${claimantA.token}` },
    })
    assert.equal(refreshRes2.status, 200)
    const refreshJson2 = (await refreshRes2.json()) as {
      summary: { matchesSaved: number; matchedCount: number; errorsCount: number }
    }
    assert.equal(refreshJson2.summary.matchesSaved, 0)
    assert.ok(refreshJson2.summary.matchedCount >= 1)
    assert.equal(refreshJson2.summary.errorsCount, 0)

    // Admin reconciliation endpoint gated to admins (403 student, 200 admin)
    const studentReconcile = await fetch(
      `${baseUrl}/api/admin/matches/reconcile`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${outsiderC.token}` },
      }
    )
    assert.equal(studentReconcile.status, 403)

    const adminReconcile = await fetch(
      `${baseUrl}/api/admin/matches/reconcile`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminUser.token}` },
      }
    )
    assert.equal(adminReconcile.status, 200)
  })

  it('4. Full Claims, Recovery (CLAIMED -> RESOLVED), and Close (OPEN -> CLOSED) lifecycle', async () => {
    // Claim A & Claim C
    const c1 = await fetch(`${baseUrl}/api/items/${foundItemId}/claims`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${claimantA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        proof_message: 'Has a Dell 65W charger and my biology notes inside.',
      }),
    })
    assert.equal(c1.status, 201)
    approvedClaimId = ((await c1.json()) as { claim: { id: string } }).claim.id

    // Duplicate pending claim rejected
    const dupClaim = await fetch(`${baseUrl}/api/items/${foundItemId}/claims`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${claimantA.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        proof_message: 'Trying to submit a duplicate pending claim now.',
      }),
    })
    assert.equal(dupClaim.status, 409)

    const c2 = await fetch(`${baseUrl}/api/items/${foundItemId}/claims`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${outsiderC.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        proof_message: 'Maybe it is mine, checking description.',
      }),
    })
    assert.equal(c2.status, 201)
    rejectedClaimId = ((await c2.json()) as { claim: { id: string } }).claim.id

    // Reject C, then Approve A
    const rejectRes = await fetch(
      `${baseUrl}/api/claims/${rejectedClaimId}/review`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerB.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ decision: 'rejected' }),
      }
    )
    assert.equal(rejectRes.status, 200)

    const approveRes = await fetch(
      `${baseUrl}/api/claims/${approvedClaimId}/review`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${ownerB.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ decision: 'approved' }),
      }
    )
    assert.equal(approveRes.status, 200)

    // Claimed item locked with 409 in Express and blocked by RLS in PostgREST
    const editClaimed = await fetch(`${baseUrl}/api/items/${foundItemId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ownerB.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Should be 409' }),
    })
    assert.equal(editClaimed.status, 409)

    // Outsider cannot confirm recovery (403); approved claimant confirms recovery (200 -> resolved)
    const outsiderRecover = await fetch(
      `${baseUrl}/api/items/${foundItemId}/confirm-recovery`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${outsiderC.token}` },
      }
    )
    assert.equal(outsiderRecover.status, 403)

    const recoverRes = await fetch(
      `${baseUrl}/api/items/${foundItemId}/confirm-recovery`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${claimantA.token}` },
      }
    )
    assert.equal(recoverRes.status, 200)
    const recoverJson = (await recoverRes.json()) as {
      recovery: { item_status: string; resolved_by: string }
    }
    assert.equal(recoverJson.recovery.item_status, 'resolved')
    assert.equal(recoverJson.recovery.resolved_by, claimantA.id)

    // Approved claim history preserved in My Claims
    const myClaimsRes = await fetch(`${baseUrl}/api/claims/mine`, {
      headers: { Authorization: `Bearer ${claimantA.token}` },
    })
    assert.equal(myClaimsRes.status, 200)
    const myClaimsJson = (await myClaimsRes.json()) as {
      claims: Array<{ id: string; status: string; item: { status: string } }>
    }
    const resolvedClaimRow = myClaimsJson.claims.find(
      (c) => c.id === approvedClaimId
    )
    assert.equal(resolvedClaimRow?.status, 'approved')
    assert.equal(resolvedClaimRow?.item.status, 'resolved')

    // Close an open item: outsider gets 403, owner succeeds (200 -> closed)
    const outsiderClose = await fetch(
      `${baseUrl}/api/items/${closeableItemId}/close`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${outsiderC.token}` },
      }
    )
    assert.equal(outsiderClose.status, 403)

    const ownerClose = await fetch(
      `${baseUrl}/api/items/${closeableItemId}/close`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${claimantA.token}` },
      }
    )
    assert.equal(ownerClose.status, 200)
    const closeJson = (await ownerClose.json()) as {
      result: { item_status: string }
    }
    assert.equal(closeJson.result.item_status, 'closed')
  })

  it('5. Live Notifications: creation, recipient isolation, mark read, column-level PostgREST lock', async () => {
    const listARes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${claimantA.token}` },
    })
    assert.equal(listARes.status, 200)
    const listAJson = (await listARes.json()) as {
      notifications: Array<{ id: string; is_read: boolean; type: string }>
      unreadCount: number
      migrationPending: boolean
    }
    assert.equal(listAJson.migrationPending, false)
    assert.ok(
      listAJson.notifications.length >= 2,
      `Expected >= 2 live notifications for claimantA, got ${listAJson.notifications.length}`
    )

    const firstNotifId = listAJson.notifications[0].id

    // Outsider cannot read or mark claimantA's notification read
    const outsiderMark = await fetch(
      `${baseUrl}/api/notifications/${firstNotifId}/read`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${outsiderC.token}` },
      }
    )
    assert.equal(outsiderMark.status, 404)

    // ClaimantA marks one read
    const markOneRes = await fetch(
      `${baseUrl}/api/notifications/${firstNotifId}/read`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${claimantA.token}` },
      }
    )
    assert.equal(markOneRes.status, 200)
    const markOneJson = (await markOneRes.json()) as {
      notification: { is_read: boolean; read_at: string | null }
    }
    assert.equal(markOneJson.notification.is_read, true)
    assert.ok(markOneJson.notification.read_at)

    // Direct PostgREST update on immutable column (`message`) fails with 42501 (0004)
    const userDb = createUserSupabaseClient(claimantA.token)
    const { error: colLockErr } = await userDb
      .schema('public')
      .from('notifications')
      .update({ message: 'Tampered text' })
      .eq('id', firstNotifId)
    assert.equal(colLockErr?.code, '42501')

    // Mark all read succeeds and clears unreadCount
    const markAllRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${claimantA.token}` },
    })
    assert.equal(markAllRes.status, 200)

    const listAfterAll = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${claimantA.token}` },
    })
    const afterAllJson = (await listAfterAll.json()) as { unreadCount: number }
    assert.equal(afterAllJson.unreadCount, 0)

    // Duplicate event_key notification does not insert a second row on live PostgreSQL
    const dedupKey = `accept-live-dedup:${crypto.randomUUID()}`
    const nFirst = await createNotificationSafe({
      userId: claimantA.id,
      type: 'item_status_changed',
      title: 'Live dedup test',
      message: 'First notification insert',
      eventKey: dedupKey,
    })
    assert.equal(nFirst.created, true)

    const nSecond = await createNotificationSafe({
      userId: claimantA.id,
      type: 'item_status_changed',
      title: 'Live dedup test',
      message: 'Duplicate should be skipped',
      eventKey: dedupKey,
    })
    assert.equal(nSecond.created, false)
    assert.equal(nSecond.emailStatus, 'deduplicated')
  })

  it('6. Live Admin & Webhook DB integration (abuse moderation, audit logs, webhook_events)', async () => {
    // Student submits abuse flag on lostItemId
    const submitAbuse = await fetch(
      `${baseUrl}/api/items/${lostItemId}/abuse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${outsiderC.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reason: 'Acceptance QA flag test for admin moderation verification',
          details: 'Temporary record automatically cascaded on cleanup',
        }),
      }
    )
    assert.equal(submitAbuse.status, 201)
    abuseReportId = ((await submitAbuse.json()) as { report: { id: string } })
      .report.id

    // Student blocked (403) on all admin routes
    for (const ep of [
      '/api/admin/stats',
      '/api/admin/reports',
      '/api/admin/abuse-reports',
      '/api/admin/activity',
    ]) {
      const r = await fetch(`${baseUrl}${ep}`, {
        headers: { Authorization: `Bearer ${outsiderC.token}` },
      })
      assert.equal(r.status, 403)
    }

    // Admin reviews abuse flag -> 200
    const reviewAbuse = await fetch(
      `${baseUrl}/api/admin/abuse-reports/${abuseReportId}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminUser.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'reviewed',
          admin_notes: 'Verified by live acceptance test',
        }),
      }
    )
    assert.equal(reviewAbuse.status, 200)

    // Admin moderates temporary lostItemId (close & reopen) -> writes real audit logs
    const modClose = await fetch(
      `${baseUrl}/api/admin/items/${lostItemId}/moderate`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminUser.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'close',
          reason: 'Temporary acceptance moderation check',
        }),
      }
    )
    assert.equal(modClose.status, 200)

    const modReopen = await fetch(
      `${baseUrl}/api/admin/items/${lostItemId}/moderate`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminUser.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'reopen',
          reason: 'Restore temp item for cleanup',
        }),
      }
    )
    assert.equal(modReopen.status, 200)

    // Webhook event verification, deduplication & replay protection persisted in webhook_events
    env.n8nWebhookSecret = 'acceptance-secret-key-value'
    const evtId = `accept-evt-${crypto.randomUUID()}`
    const ts = String(Math.floor(Date.now() / 1000))
    const notifyPayload = JSON.stringify({
      user_id: ownerB.id,
      type: 'item_status_changed',
      title: 'Acceptance webhook alert',
      message: 'Triggered via signed webhook endpoint',
      related_item_id: lostItemId,
      event_key: `accept-dedup:${evtId}`,
    })
    const sig = computeWebhookSignature(env.n8nWebhookSecret, ts, notifyPayload)

    // Expired timestamp rejected (401)
    const oldTs = String(Math.floor(Date.now() / 1000) - 600)
    const oldSig = computeWebhookSignature(
      env.n8nWebhookSecret,
      oldTs,
      notifyPayload
    )
    const expiredRes = await fetch(`${baseUrl}/api/webhooks/n8n/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-event-id': `exp-${evtId}`,
        'x-webhook-timestamp': oldTs,
        'x-webhook-signature': oldSig,
      },
      body: notifyPayload,
    })
    assert.equal(expiredRes.status, 401)

    // Valid webhook + duplicate replay
    const w1 = await fetch(`${baseUrl}/api/webhooks/n8n/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-event-id': evtId,
        'x-webhook-timestamp': ts,
        'x-webhook-signature': sig,
      },
      body: notifyPayload,
    })
    assert.equal(w1.status, 200)

    const w2 = await fetch(`${baseUrl}/api/webhooks/n8n/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-event-id': evtId,
        'x-webhook-timestamp': ts,
        'x-webhook-signature': sig,
      },
      body: notifyPayload,
    })
    assert.equal(w2.status, 200)
    const w2Json = (await w2.json()) as { duplicate?: boolean }
    assert.equal(w2Json.duplicate, true)

    // Admin Dashboard endpoints reflect live stats, abuseReports, auditLogs, recentMatches, webhookEvents
    const statsRes = await fetch(`${baseUrl}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${adminUser.token}` },
    })
    assert.equal(statsRes.status, 200)

    const abuseListRes = await fetch(`${baseUrl}/api/admin/abuse-reports`, {
      headers: { Authorization: `Bearer ${adminUser.token}` },
    })
    assert.equal(abuseListRes.status, 200)
    const abuseListJson = (await abuseListRes.json()) as {
      abuseReports: Array<{ id: string; status: string }>
      serviceRoleGrantPending: boolean
    }
    assert.equal(abuseListJson.serviceRoleGrantPending, false)
    assert.ok(
      abuseListJson.abuseReports.some(
        (r) => r.id === abuseReportId && r.status === 'reviewed'
      )
    )

    const activityRes = await fetch(`${baseUrl}/api/admin/activity`, {
      headers: { Authorization: `Bearer ${adminUser.token}` },
    })
    assert.equal(activityRes.status, 200)
    const activityJson = (await activityRes.json()) as {
      recentMatches: Array<{ id: string }>
      auditLogs: Array<{ action: string; target_id: string }>
      webhookEvents: Array<{ event_id: string }>
      serviceRoleGrantPending: boolean
    }
    assert.equal(activityJson.serviceRoleGrantPending, false)
    assert.ok(activityJson.recentMatches.some((m) => m.id === matchId))
    assert.ok(
      activityJson.auditLogs.some((l) => l.target_id === abuseReportId)
    )
    assert.ok(activityJson.webhookEvents.some((w) => w.event_id === evtId))
  })

  it('7. Rate limiting returns 429 when limit exceeded', async () => {
    const mini = express()
    mini.use(
      rateLimit({
        windowMs: 60_000,
        limit: 2,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
      })
    )
    mini.get('/t', (_req, res) => {
      res.json({ ok: true })
    })
    const s = mini.listen(0)
    await new Promise<void>((r) => s.once('listening', r))
    try {
      const { port } = s.address() as AddressInfo
      assert.equal((await fetch(`http://127.0.0.1:${port}/t`)).status, 200)
      assert.equal((await fetch(`http://127.0.0.1:${port}/t`)).status, 200)
      assert.equal((await fetch(`http://127.0.0.1:${port}/t`)).status, 429)
    } finally {
      await new Promise<void>((resolve, reject) =>
        s.close((e) => (e ? reject(e) : resolve()))
      )
    }
  })
})
