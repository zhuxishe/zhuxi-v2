import { unstable_rethrow } from "next/navigation"
import { fetchPlayerActivitySettings } from "@/lib/player-activity/queries"
import { createClient } from "@/lib/supabase/server"

type PlayerClient = Awaited<ReturnType<typeof createClient>>

export async function fetchRoundActivityOrganizers(roundIds: string[], db?: PlayerClient) {
  try {
    if (!roundIds.length) return new Map<string, string>()
    return await readOrganizers([...new Set(roundIds)], db ?? await createClient())
  } catch (error) {
    unstable_rethrow(error)
    console.warn("[fetchRoundActivityOrganizers] Activity organizer lookup unavailable")
    return new Map<string, string>()
  }
}

async function readOrganizers(ids: string[], client: PlayerClient) {
  const names = new Map<string, string>()
  // Keep each PostgREST URL bounded even for players with a long history.
  const batchSize = 100
  for (let start = 0; start < ids.length; start += batchSize) {
    const { data, error } = await client.from("past_event_reviews")
      .select("registration_round_id, organizer_name")
      .in("registration_round_id", ids.slice(start, start + batchSize))
      .eq("is_player_visible", true)
      .is("archived_at", null)
      .in("status", ["published", "cancelled"])
      .not("organizer_name", "is", null)
    // Older schemas still support registration without the optional byline.
    if (error && ["42703", "PGRST204"].includes(error.code) && /organizer_name|registration_round_id/.test(error.message)) return new Map<string, string>()
    if (error) throw new Error("Unable to load activity organizers", { cause: error })
    for (const row of data ?? []) {
      const name = row.organizer_name?.trim()
      if (row.registration_round_id && name) names.set(row.registration_round_id, name)
    }
  }
  if (names.size && !(await fetchPlayerActivitySettings()).largeActivitiesEnabled) names.clear()
  return names
}
