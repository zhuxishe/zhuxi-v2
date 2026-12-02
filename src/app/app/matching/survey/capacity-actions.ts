"use server"

import { requirePlayer } from "@/lib/auth/player"
import { createClient } from "@/lib/supabase/server"
import { fetchRoundCapacities } from "@/lib/queries/round-capacities"

export async function readMyRoundCapacity(roundId: string) {
  await requirePlayer()
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(roundId)) throw new Error("Invalid round")
  return (await fetchRoundCapacities([roundId], await createClient())).get(roundId) ?? null
}
