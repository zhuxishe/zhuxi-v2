import { supabaseQuery } from './supabase'

export async function getMyMatchCaptainVersions(): Promise<Map<string, number>> {
  try {
    const assignments = await supabaseQuery<unknown>('rpc/get_my_match_captain_results', {}, { method: 'POST', body: {} })
    if (!Array.isArray(assignments)) throw new Error('Invalid captain assignments')
    const versions = new Map<string, number>()
    for (const item of assignments) {
      if (item && typeof item.result_id === 'string' && Number.isSafeInteger(item.publication_version) && item.publication_version > 0) {
        versions.set(item.result_id, item.publication_version)
      }
    }
    return versions
  } catch {
    console.error('暂时无法读取本人的队长安排')
    return new Map()
  }
}
