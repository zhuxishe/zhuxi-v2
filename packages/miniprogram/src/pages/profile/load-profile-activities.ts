import { supabaseQuery } from '../../lib/supabase'
import { filterMiniActivitiesByMember, type MiniActivityItem, type MiniActivityRow } from './profile-activities'

export interface MiniProfileActivities {
  count: number | null
  rated: boolean
  rows: MiniActivityItem[] | null
}

interface ProfileSummary {
  member_id: string
  activity_count: number
  compatibility_state?: string
}

async function loadPeerActivities(): Promise<MiniActivityItem[]> {
  const rows = await supabaseQuery<unknown>('rpc/get_my_peer_activities', {}, { method: 'POST', body: {} })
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

export async function loadProfileActivities(memberId: string, approved: boolean, legacyCount: number): Promise<MiniProfileActivities> {
  if (approved) {
    const summary = await supabaseQuery<ProfileSummary>('rpc/get_my_profile_summary', {}, { method: 'POST', body: {} })
    if (summary?.member_id !== memberId || !Number.isSafeInteger(summary.activity_count) || summary.activity_count < 0) {
      throw new Error('Invalid member summary')
    }
    // The approved profile RPC gains this field with the peer activity migration.
    if (summary.compatibility_state !== undefined) {
      const rows = await loadPeerActivities().catch(() => null)
      return { count: summary.activity_count, rated: true, rows }
    }
  }
  const rows = await loadLegacyActivities(memberId).catch(() => null)
  return { count: legacyCount, rated: false, rows }
}
