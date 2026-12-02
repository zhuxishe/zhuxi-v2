import { supabaseQuery } from '../../lib/supabase'
import { miniSubmissionRevision } from '../../lib/round-compatibility'
import type { MiniMatchingSubmission } from '../../lib/open-round'

export async function saveMiniMatchingSurvey(roundId: string, revision: number | undefined, memberId: string,
  existing: MiniMatchingSubmission | null, answers: Record<string, unknown>) {
  if (revision !== undefined || existing?.cancelled_at) {
    const rpc = existing?.cancelled_at ? 'rejoin_my_matching_submission' : 'save_my_matching_submission'
    try {
      return await supabaseQuery(`rpc/${rpc}`, {}, { method: 'POST', body: {
        p_round_id: roundId, p_submission_id: existing?.id ?? null, p_expected_updated_at: existing?.updated_at ?? null,
        p_config_revision: revision ?? 0, p_answers: answers,
      } })
    } catch (error) {
      // Some earlier servers have configurable rounds but predate versioned matching writes.
      if (existing?.cancelled_at || existing?.cancelled_by_staff !== undefined ||
        !(error instanceof Error) || !/could not find the function.*save_my_matching_submission/i.test(error.message)) throw error
    }
  }
  return supabaseQuery('match_round_submissions', { on_conflict: 'round_id,member_id' }, {
    method: 'POST', body: { ...answers, round_id: roundId, member_id: memberId, ...miniSubmissionRevision(revision) },
  })
}
