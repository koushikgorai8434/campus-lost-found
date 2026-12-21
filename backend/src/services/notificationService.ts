import { supabaseAdmin } from '../config/supabase.js'
import { sendEmailNotification } from './emailService.js'

export type NotificationType =
  | 'potential_match'
  | 'claim_submitted'
  | 'claim_approved'
  | 'claim_rejected'
  | 'recovery_confirmed'
  | 'item_status_changed'
  | 'moderation_notice'

export interface CreateNotificationInput {
  userId: string
  type: NotificationType
  title: string
  message: string
  relatedItemId?: string | null
  relatedClaimId?: string | null
  eventKey?: string | null
  sendEmail?: boolean
}

export async function createNotificationSafe(
  input: CreateNotificationInput
): Promise<{ created: boolean; emailStatus: string }> {
  let created = false

  try {
    const insertRow: Record<string, unknown> = {
      user_id: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      related_item_id: input.relatedItemId ?? null,
      related_claim_id: input.relatedClaimId ?? null,
    }

    if (input.eventKey) {
      insertRow.event_key = input.eventKey
    }

    const { error } = await supabaseAdmin
      .schema('public')
      .from('notifications')
      .insert(insertRow)

    if (!error) {
      created = true
    } else if (error.code === '23505') {
      // Duplicate event_key: idempotently skip
      return { created: false, emailStatus: 'deduplicated' }
    }
  } catch {
    // Notifications table may not be migrated yet; fail silently so core flows never break
  }

  let emailStatus = 'skipped'
  if (input.sendEmail) {
    try {
      const { data: userRes } = await supabaseAdmin.auth.admin.getUserById(
        input.userId
      )
      const recipientEmail = userRes?.user?.email
      if (recipientEmail) {
        const result = await sendEmailNotification({
          to: recipientEmail,
          subject: `[Campus Lost & Found] ${input.title}`,
          text: input.message,
        })
        emailStatus = result.status
      }
    } catch {
      emailStatus = 'failed'
    }
  }

  return { created, emailStatus }
}
