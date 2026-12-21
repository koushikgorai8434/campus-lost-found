import { env } from '../config/env.js'
import { supabaseAdmin } from '../config/supabase.js'
import { createNotificationSafe } from './notificationService.js'

export interface MatchableItem {
  id: string
  user_id: string
  type: 'lost' | 'found'
  status: string
  title: string
  description: string
  category: string
  location: string
  occurred_at: string | null
  created_at: string
}

export interface MatchEvaluation {
  confidenceScore: number
  reasoning: string
  mode: 'ai_provider' | 'deterministic_fallback'
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'near',
  'from',
  'this',
  'that',
  'into',
  'inside',
  'outside',
  'item',
  'lost',
  'found',
  'campus',
  'building',
  'left',
  'around',
  'small',
  'large',
  'contains',
])

const SYNONYM_MAP: Record<string, string> = {
  dark: 'black',
  charcoal: 'black',
  navy: 'blue',
  cobalt: 'blue',
  bag: 'backpack',
  rucksack: 'backpack',
  knapsack: 'backpack',
  bookbag: 'backpack',
  satchel: 'backpack',
  adapter: 'charger',
  powerbrick: 'charger',
  cord: 'cable',
  wire: 'cable',
  airpods: 'earbuds',
  earphones: 'earbuds',
  headphones: 'earbuds',
  buds: 'earbuds',
  flask: 'bottle',
  hydroflask: 'bottle',
  thermos: 'bottle',
  tumbler: 'bottle',
  cellphone: 'phone',
  smartphone: 'phone',
  iphone: 'phone',
  android: 'phone',
  keychain: 'keys',
  keyring: 'keys',
  lanyard: 'keys',
  laptop: 'computer',
  macbook: 'computer',
  notebook: 'computer',
  spectacles: 'glasses',
  eyeglasses: 'glasses',
  sunglasses: 'glasses',
  entrance: 'front',
  door: 'front',
  lobby: 'front',
}

function tokenize(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length >= 2 && !STOP_WORDS.has(word))
    .map((word) => SYNONYM_MAP[word] ?? word)

  return new Set(tokens)
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): {
  score: number
  shared: string[]
} {
  if (a.size === 0 || b.size === 0) {
    return { score: 0, shared: [] }
  }

  const shared: string[] = []
  for (const token of a) {
    if (b.has(token)) {
      shared.push(token)
    }
  }

  const unionSize = new Set([...a, ...b]).size
  return {
    score: unionSize === 0 ? 0 : shared.length / unionSize,
    shared,
  }
}

function computeDateProximityScore(
  dateA: string | null,
  dateB: string | null
): { score: number; label: string } {
  if (!dateA || !dateB) {
    return { score: 0.5, label: 'approximate timeframe' }
  }

  const msA = Date.parse(dateA)
  const msB = Date.parse(dateB)
  if (Number.isNaN(msA) || Number.isNaN(msB)) {
    return { score: 0.5, label: 'approximate timeframe' }
  }

  const diffHours = Math.abs(msA - msB) / (1000 * 60 * 60)
  if (diffHours <= 24) return { score: 1, label: 'within 24 hours' }
  if (diffHours <= 72) return { score: 0.8, label: 'within 3 days' }
  if (diffHours <= 168) return { score: 0.55, label: 'within 7 days' }
  if (diffHours <= 720) return { score: 0.25, label: 'within 30 days' }
  return { score: 0.05, label: 'more than 30 days apart' }
}

export function scoreItemPairDeterministic(
  lostItem: MatchableItem,
  foundItem: MatchableItem
): MatchEvaluation {
  const lostTitleTokens = tokenize(lostItem.title)
  const foundTitleTokens = tokenize(foundItem.title)
  const titleSim = jaccardSimilarity(lostTitleTokens, foundTitleTokens)

  const lostDescTokens = tokenize(`${lostItem.title} ${lostItem.description}`)
  const foundDescTokens = tokenize(`${foundItem.title} ${foundItem.description}`)
  const descSim = jaccardSimilarity(lostDescTokens, foundDescTokens)

  const lostLocTokens = tokenize(lostItem.location)
  const foundLocTokens = tokenize(foundItem.location)
  const locSim = jaccardSimilarity(lostLocTokens, foundLocTokens)

  const sameCategory =
    lostItem.category.trim().toLowerCase() ===
    foundItem.category.trim().toLowerCase()
  const categoryScore = sameCategory ? 1 : 0

  const timeSim = computeDateProximityScore(
    lostItem.occurred_at ?? lostItem.created_at,
    foundItem.occurred_at ?? foundItem.created_at
  )

  const weighted =
    titleSim.score * 0.34 +
    descSim.score * 0.31 +
    categoryScore * 0.15 +
    locSim.score * 0.13 +
    timeSim.score * 0.07

  const clamped = Math.min(0.99, Math.max(0, Number(weighted.toFixed(2))))

  const reasons: string[] = []
  if (titleSim.shared.length > 0) {
    reasons.push(`Title keywords match (${titleSim.shared.join(', ')})`)
  }
  if (descSim.shared.length > 0) {
    reasons.push(`Description details align (${descSim.shared.join(', ')})`)
  }
  if (sameCategory) {
    reasons.push(`Same category (${lostItem.category})`)
  }
  if (locSim.shared.length > 0) {
    reasons.push(`Nearby location (${locSim.shared.join(', ')})`)
  }
  reasons.push(`Reported ${timeSim.label}`)

  return {
    confidenceScore: clamped,
    reasoning: `[Deterministic Fallback] ${reasons.join('; ')}.`,
    mode: 'deterministic_fallback',
  }
}

async function evaluateWithAiProvider(
  lostItem: MatchableItem,
  foundItem: MatchableItem
): Promise<MatchEvaluation | null> {
  if (env.aiProvider === 'none' || !env.aiApiKey) {
    return null
  }

  const prompt = [
    'Compare this lost campus item and found campus item. Return strict JSON with keys "confidence" (number 0 to 1) and "reasoning" (short 1-2 sentence explanation without private info).',
    `LOST: title="${lostItem.title}", category="${lostItem.category}", location="${lostItem.location}", description="${lostItem.description}", occurred_at="${lostItem.occurred_at ?? lostItem.created_at}"`,
    `FOUND: title="${foundItem.title}", category="${foundItem.category}", location="${foundItem.location}", description="${foundItem.description}", occurred_at="${foundItem.occurred_at ?? foundItem.created_at}"`,
  ].join('\n')

  try {
    if (env.aiProvider === 'openai') {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.aiApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: env.aiModel || 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You evaluate lost and found item similarity. Reply with JSON {"confidence": number, "reasoning": string}.',
            },
            { role: 'user', content: prompt },
          ],
          temperature: 0.1,
        }),
      })

      if (!response.ok) return null
      const json = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>
      }
      const raw = json.choices?.[0]?.message?.content
      if (!raw) return null
      const parsed = JSON.parse(raw) as {
        confidence?: number
        reasoning?: string
      }
      if (
        typeof parsed.confidence === 'number' &&
        typeof parsed.reasoning === 'string'
      ) {
        return {
          confidenceScore: Math.min(0.99, Math.max(0, Number(parsed.confidence.toFixed(2)))),
          reasoning: `[AI Provider: OpenAI] ${parsed.reasoning}`,
          mode: 'ai_provider',
        }
      }
    } else if (env.aiProvider === 'gemini') {
      const model = env.aiModel || 'gemini-2.0-flash'
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(env.aiApiKey)}`

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.1,
          },
        }),
      })

      if (!response.ok) return null
      const json = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> }
        }>
      }
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text
      if (!raw) return null
      const parsed = JSON.parse(raw) as {
        confidence?: number
        reasoning?: string
      }
      if (
        typeof parsed.confidence === 'number' &&
        typeof parsed.reasoning === 'string'
      ) {
        return {
          confidenceScore: Math.min(0.99, Math.max(0, Number(parsed.confidence.toFixed(2)))),
          reasoning: `[AI Provider: Gemini] ${parsed.reasoning}`,
          mode: 'ai_provider',
        }
      }
    }
  } catch {
    return null
  }

  return null
}

export async function evaluateItemPair(
  lostItem: MatchableItem,
  foundItem: MatchableItem
): Promise<MatchEvaluation> {
  if (lostItem.type !== 'lost' || foundItem.type !== 'found') {
    throw new Error('Matching requires one lost item and one found item')
  }

  const fallback = scoreItemPairDeterministic(lostItem, foundItem)
  const aiResult = await evaluateWithAiProvider(lostItem, foundItem)
  if (aiResult) {
    return aiResult
  }

  return fallback
}

export const MATCH_CONFIDENCE_THRESHOLD = 0.3

export interface ItemMatchRunSummary {
  evaluatedCount: number
  matchesSaved: number
  matchedCount: number
  errorsCount: number
  mode: 'ai_provider' | 'deterministic_fallback'
}

export interface BulkMatchRunSummary {
  itemsChecked: number
  evaluatedPairs: number
  matchesSaved: number
  matchedCount: number
  errorsCount: number
  mode: 'ai_provider' | 'deterministic_fallback'
}

const MAX_MATCH_CANDIDATES = 100

export async function runMatchingForItem(
  sourceItem: MatchableItem
): Promise<ItemMatchRunSummary> {
  if (sourceItem.status !== 'open') {
    return {
      evaluatedCount: 0,
      matchesSaved: 0,
      matchedCount: 0,
      errorsCount: 0,
      mode: 'deterministic_fallback',
    }
  }

  const oppositeType = sourceItem.type === 'lost' ? 'found' : 'lost'

  const { data: candidates, error } = await supabaseAdmin
    .schema('public')
    .from('items')
    .select(
      'id, user_id, type, status, title, description, category, location, occurred_at, created_at'
    )
    .eq('type', oppositeType)
    .eq('status', 'open')
    .neq('user_id', sourceItem.user_id)
    .order('created_at', { ascending: false })
    .limit(MAX_MATCH_CANDIDATES)

  if (error) {
    console.error('[AI Matching] Failed to query opposite-type candidates:', {
      itemId: sourceItem.id,
      code: error.code,
      message: error.message,
    })
    return {
      evaluatedCount: 0,
      matchesSaved: 0,
      matchedCount: 0,
      errorsCount: 1,
      mode: 'deterministic_fallback',
    }
  }

  if (!candidates || candidates.length === 0) {
    return {
      evaluatedCount: 0,
      matchesSaved: 0,
      matchedCount: 0,
      errorsCount: 0,
      mode: 'deterministic_fallback',
    }
  }

  let matchesSaved = 0
  let matchedCount = 0
  let errorsCount = 0
  let modeUsed: 'ai_provider' | 'deterministic_fallback' = 'deterministic_fallback'

  for (const candidate of candidates as MatchableItem[]) {
    if (candidate.user_id === sourceItem.user_id || candidate.type === sourceItem.type) {
      continue
    }

    const lostItem = sourceItem.type === 'lost' ? sourceItem : candidate
    const foundItem = sourceItem.type === 'found' ? sourceItem : candidate

    const evaluation = await evaluateItemPair(lostItem, foundItem)
    modeUsed = evaluation.mode

    if (evaluation.confidenceScore < MATCH_CONFIDENCE_THRESHOLD) {
      continue
    }

    const providerName =
      evaluation.mode === 'ai_provider' ? env.aiProvider : 'deterministic'

    const { data: existingMatch, error: lookupError } = await supabaseAdmin
      .schema('public')
      .from('ai_matches')
      .select('id, status')
      .eq('lost_item_id', lostItem.id)
      .eq('found_item_id', foundItem.id)
      .maybeSingle()

    if (lookupError) {
      errorsCount += 1
      console.error('[AI Matching] Failed to check existing match pair:', {
        code: lookupError.code,
        message: lookupError.message,
      })
      continue
    }

    if (existingMatch) {
      matchedCount += 1
      if (existingMatch.status === 'suggested') {
        const { error: updateError } = await supabaseAdmin
          .schema('public')
          .from('ai_matches')
          .update({
            confidence_score: evaluation.confidenceScore,
            reasoning: evaluation.reasoning,
            provider: providerName,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingMatch.id)

        if (updateError) {
          errorsCount += 1
          console.error('[AI Matching] Failed to refresh suggested match:', {
            matchId: existingMatch.id,
            code: updateError.code,
            message: updateError.message,
          })
        }
      }
      continue
    }

    const { error: insertError } = await supabaseAdmin
      .schema('public')
      .from('ai_matches')
      .insert({
        lost_item_id: lostItem.id,
        found_item_id: foundItem.id,
        confidence_score: evaluation.confidenceScore,
        reasoning: evaluation.reasoning,
        status: 'suggested',
        provider: providerName,
      })

    if (insertError) {
      if (insertError.code === '23505') {
        // Concurrent request inserted the exact pair first; treat idempotently as matched
        matchedCount += 1
      } else {
        errorsCount += 1
        console.error('[AI Matching] Failed to persist match candidate:', {
          lostItemId: lostItem.id,
          foundItemId: foundItem.id,
          code: insertError.code,
          message: insertError.message,
        })
      }
      continue
    }

    matchesSaved += 1
    matchedCount += 1
    const scorePct = Math.round(evaluation.confidenceScore * 100)

    await createNotificationSafe({
      userId: lostItem.user_id,
      type: 'potential_match',
      title: `Potential match (${scorePct}%) for "${lostItem.title}"`,
      message: `A found report ("${foundItem.title}") may match your lost item. ${evaluation.reasoning}`,
      relatedItemId: foundItem.id,
      eventKey: `match:${lostItem.id}:${foundItem.id}:lost`,
      sendEmail: true,
    })

    await createNotificationSafe({
      userId: foundItem.user_id,
      type: 'potential_match',
      title: `Potential match (${scorePct}%) for "${foundItem.title}"`,
      message: `A lost report ("${lostItem.title}") may match the item you found. ${evaluation.reasoning}`,
      relatedItemId: lostItem.id,
      eventKey: `match:${lostItem.id}:${foundItem.id}:found`,
      sendEmail: true,
    })
  }

  return {
    evaluatedCount: candidates.length,
    matchesSaved,
    matchedCount,
    errorsCount,
    mode: modeUsed,
  }
}

export async function runMatchingForUser(
  userId: string
): Promise<BulkMatchRunSummary> {
  const { data: userOpenItems, error } = await supabaseAdmin
    .schema('public')
    .from('items')
    .select(
      'id, user_id, type, status, title, description, category, location, occurred_at, created_at'
    )
    .eq('user_id', userId)
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) {
    console.error('[AI Matching] Failed to fetch user open items for refresh:', {
      code: error.code,
      message: error.message,
    })
    throw new Error('Unable to load open items for match refresh')
  }

  const items = (userOpenItems ?? []) as MatchableItem[]
  let evaluatedPairs = 0
  let matchesSaved = 0
  let matchedCount = 0
  let errorsCount = 0
  let modeUsed: 'ai_provider' | 'deterministic_fallback' = 'deterministic_fallback'

  for (const item of items) {
    const summary = await runMatchingForItem(item)
    evaluatedPairs += summary.evaluatedCount
    matchesSaved += summary.matchesSaved
    matchedCount += summary.matchedCount
    errorsCount += summary.errorsCount
    if (summary.mode === 'ai_provider') {
      modeUsed = 'ai_provider'
    }
  }

  return {
    itemsChecked: items.length,
    evaluatedPairs,
    matchesSaved,
    matchedCount,
    errorsCount,
    mode: modeUsed,
  }
}

export async function reconcileAllOpenMatches(): Promise<BulkMatchRunSummary> {
  const { data: openLostItems, error } = await supabaseAdmin
    .schema('public')
    .from('items')
    .select(
      'id, user_id, type, status, title, description, category, location, occurred_at, created_at'
    )
    .eq('type', 'lost')
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(200)

  if (error) {
    console.error('[AI Matching] Failed to fetch open lost items for reconciliation:', {
      code: error.code,
      message: error.message,
    })
    throw new Error('Unable to reconcile open reports')
  }

  const lostItems = (openLostItems ?? []) as MatchableItem[]
  let evaluatedPairs = 0
  let matchesSaved = 0
  let matchedCount = 0
  let errorsCount = 0
  let modeUsed: 'ai_provider' | 'deterministic_fallback' = 'deterministic_fallback'

  for (const lostItem of lostItems) {
    const summary = await runMatchingForItem(lostItem)
    evaluatedPairs += summary.evaluatedCount
    matchesSaved += summary.matchesSaved
    matchedCount += summary.matchedCount
    errorsCount += summary.errorsCount
    if (summary.mode === 'ai_provider') {
      modeUsed = 'ai_provider'
    }
  }

  return {
    itemsChecked: lostItems.length,
    evaluatedPairs,
    matchesSaved,
    matchedCount,
    errorsCount,
    mode: modeUsed,
  }
}

export async function expireMatchesForItem(itemId: string): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .schema('public')
      .from('ai_matches')
      .update({
        status: 'dismissed',
        updated_at: new Date().toISOString(),
      })
      .or(`lost_item_id.eq.${itemId},found_item_id.eq.${itemId}`)
      .eq('status', 'suggested')

    if (error) {
      console.error('[AI Matching] Failed to expire matches for item:', {
        itemId,
        code: error.code,
        message: error.message,
      })
    }
  } catch {
    // Do not fail item lifecycle transition if match cleanup fails
  }
}
