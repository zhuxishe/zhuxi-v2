import { supabaseQuery } from '../../lib/supabase'
import { filterMiniActivitiesByMember, type MiniActivityItem, type MiniActivityRow } from './profile-activities'

export interface MiniProfileActivities {
  count: number
  basis: 'participated' | 'rated' | 'legacy'
  rows: MiniActivityItem[] | null
}

interface ProfileSummary {
  member_id: string
  activity_count: number
  compatibility_state?: string
  activity_count_basis?: 'participated'
}

async function loadRecentActivities(basis: 'participated' | 'rated'): Promise<MiniActivityItem[]> {
  const endpoint = basis === 'participated' ? 'rpc/get_my_participated_activities' : 'rpc/get_my_peer_activities'
  const rows = await supabaseQuery<unknown>(endpoint, {}, { method: 'POST', body: {} })
  if (!Array.isArray(rows)) throw new Error('Invalid activity response')
  return rows.map(row => {
    if (!row || typeof row.id !== 'string' || typeof row.title !== 'string'
      || (row.activity_date !== null && typeof row.activity_date !== 'string')) {
      throw new Error('Invalid activity')
    }
    return { id: row.id, title: row.title, location: '', activityDate: row.activity_date ?? '' }
  })
}

async function loadLegacyActivities(memberId: string) {
  const rows = await supabaseQuery<MiniActivityRow[]>('activity_records', {
    select: 'id,title,location,activity_date,participant_ids',
    order: 'activity_date.desc',
    limit: '200',
  })
  return filterMiniActivitiesByMember(rows, memberId).slice(0, 10)
}

async function readSummary(memberId: string): Promise<ProfileSummary> {
  const summary = await supabaseQuery<ProfileSummary>('rpc/get_my_profile_summary', {}, { method: 'POST', body: {} })
  if (summary?.member_id !== memberId || !Number.isSafeInteger(summary.activity_count) || summary.activity_count < 0) {
    throw new Error('Invalid member summary')
  }
  return summary
}

async function fromSummary(summary: ProfileSummary, basis: 'participated' | 'rated'): Promise<MiniProfileActivities> {
  const rows = await loadRecentActivities(basis).catch(() => null)
  return { count: summary.activity_count, basis, rows }
}

// The standalone activity page keeps its legacy attendance details separately.
export async function loadParticipatedActivities(memberId: string): Promise<MiniProfileActivities | null> {
  const summary = await readSummary(memberId)
  return summary.activity_count_basis === 'participated' ? fromSummary(summary, 'participated') : null
}

export async function loadProfileActivities(memberId: string, approved: boolean, legacyCount: number): Promise<MiniProfileActivities> {
  if (approved) {
    const summary = await readSummary(memberId)
    if (summary.activity_count_basis === 'participated') return fromSummary(summary, 'participated')
    if (summary.compatibility_state !== undefined) return fromSummary(summary, 'rated')
  }
  const rows = await loadLegacyActivities(memberId).catch(() => null)
  return { count: legacyCount, basis: 'legacy', rows }
}
