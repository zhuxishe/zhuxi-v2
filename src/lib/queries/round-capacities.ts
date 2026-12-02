import type { createClient } from "@/lib/supabase/server"
import type { RoundRegistrationCapacity } from "@/lib/matching/registration-capacity"

export async function fetchRoundCapacities(roundIds: string[], db: Awaited<ReturnType<typeof createClient>>) {
  const capacities = new Map<string, RoundRegistrationCapacity>()
  if (!roundIds.length) return capacities
  const { data, error } = await db.rpc("get_round_registration_capacities", { p_round_ids: roundIds })
  // App and database releases can arrive in either order. An older database has no caps.
  if (error && ["PGRST202", "42883"].includes(error.code) && error.message.includes("get_round_registration_capacities")) return capacities
  if (error) throw new Error("Unable to load round registration capacities", { cause: error })
  for (const row of data ?? []) {
    capacities.set(row.round_id, { limit: row.capacity, count: row.registered_count, isRegistered: row.is_registered })
  }
  return capacities
}
