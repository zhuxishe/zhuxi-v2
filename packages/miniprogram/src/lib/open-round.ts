import { supabaseQuery } from './supabase'
import { MiniOpenRound } from './round-state'
import { selectCompatibleMiniRound } from './round-compatibility'
import { fetchMiniRoundCapacity } from './round-capacity'

export interface MiniMatchingSubmission {
  id: string
  updated_at?: string | null
  cancelled_at?: string | null
  cancelled_by_staff?: boolean
  game_type_pref?: string
  gender_pref?: string
  availability?: Record<string, string[]>
  interest_tags?: string[]
  social_style?: string | null
  message?: string | null
}

export async function fetchMiniSubmission(round: MiniOpenRound, memberId: string, withAnswers = false) {
  const columns = withAnswers ? 'id,updated_at,game_type_pref,gender_pref,availability,interest_tags,social_style,message' : 'id'
  const read = (select: string) => supabaseQuery<MiniMatchingSubmission[]>('match_round_submissions', {
    select, round_id: `eq.${round.id}`, member_id: `eq.${memberId}`,
  })
  // Older matching-only schemas do not have cancellation columns.
  if (round.config_revision !== undefined) {
    if (withAnswers) {
      try { return (await read(`${columns},cancelled_at,cancelled_by_staff`))?.[0] ?? null }
      catch (error) { if (!missingCancellationColumn(error)) throw error }
    }
    try { return (await read(`${columns},cancelled_at`))?.[0] ?? null }
    catch (error) { if (!missingCancellationColumn(error)) throw error }
  }
  return (await read(columns))?.[0] ?? null
}

function missingCancellationColumn(error: unknown) {
  return error instanceof Error && /column.*cancelled_(by_staff|at).*does not exist|could not find.*cancelled_(by_staff|at).*column/i.test(error.message)
}

export async function fetchMiniOpenRound(now = new Date()): Promise<MiniOpenRound | null> {
  for (let offset = 0; ; offset += 100) {
    const rounds = await supabaseQuery<MiniOpenRound[]>('match_rounds', {
      select: '*', status: 'eq.open',
      deleted_at: 'is.null',
      survey_start: `lte.${now.toISOString()}`, survey_end: `gt.${now.toISOString()}`,
      order: 'survey_end.asc,id.asc', limit: '100', offset: String(offset),
    })
    const compatible = selectCompatibleMiniRound(rounds ?? [], now)
    if (compatible) return compatible
    if (!rounds || rounds.length < 100) return null
  }
}

export async function loadMiniRoundState(memberId: string) {
  const openRound = await fetchMiniOpenRound()
  if (!openRound) return { openRound: null, hasSubmission: false }

  const [capacity, submission] = await Promise.all([fetchMiniRoundCapacity(openRound.id), fetchMiniSubmission(openRound, memberId)])

  return {
    openRound: { ...openRound, registrationCapacity: capacity, previouslyCancelled: Boolean(submission?.cancelled_at) },
    hasSubmission: Boolean(submission && !submission.cancelled_at),
  }
}
