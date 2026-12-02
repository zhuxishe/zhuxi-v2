import { supabaseQuery } from './supabase'

export interface MiniRoundCapacity {
  capacity: number
  registered_count: number
  is_registered: boolean
}

/** Unmigrated databases have no capacity rule. All writes still use the database guard. */
export async function fetchMiniRoundCapacity(roundId: string): Promise<MiniRoundCapacity | null> {
  try {
    const rows = await supabaseQuery<MiniRoundCapacity[]>('rpc/get_round_registration_capacities', {}, {
      method: 'POST', body: { p_round_ids: [roundId] },
    })
    return rows[0] ?? null
  } catch (error) {
    if (error instanceof Error && /could not find the function.*get_round_registration_capacities/i.test(error.message)) return null
    throw error
  }
}
