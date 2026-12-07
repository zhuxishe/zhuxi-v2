import { getSurveyWindowState } from "@/lib/matching/survey-window"
import { fetchRoundCapacities } from "./round-capacities"
import { fetchRoundActivityOrganizers } from "./round-activity-organizers"
import { createClient } from "@/lib/supabase/server"
import type { PlayerParticipationRecord, PlayerParticipationDetail } from "@/types/player-participation"

const ROUND_COLUMNS = "id, round_name, status, purpose, survey_start, survey_end, activity_start, activity_end, content_config, config_revision" as const
const PAGE_SIZE = 100

/** Start with this member's submissions so closing a round never removes their record. */
export async function fetchPlayerParticipationRecords(memberId: string): Promise<PlayerParticipationRecord[]> {
  const db = await createClient()
  const records: PlayerParticipationRecord[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await db.from("match_round_submissions")
      .select(`id, created_at, updated_at, cancelled_at, cancelled_by_staff, round:match_rounds!inner(${ROUND_COLUMNS})`)
      .eq("member_id", memberId)
      .is("round.deleted_at", null)
      .order("created_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error) throw new Error("Unable to load your participation records")
    const page = data ?? []
    const rejoinable = page.filter(({ cancelled_at, round }) => cancelled_at && round.purpose !== "announcement" && getSurveyWindowState(round) === "open")
    const capacities = await fetchRoundCapacities(rejoinable.map(({ round }) => round.id), db)
    records.push(...page.map((record) => {
      const capacity = capacities.get(record.round.id)
      return capacity ? { ...record, round: { ...record.round, capacity } } : record
    }))
    if (page.length < PAGE_SIZE) break
  }
  const organizers = await fetchRoundActivityOrganizers(records.map(({ round }) => round.id), db)
  return records.map((record) => ({ ...record, organizerName: organizers.get(record.round.id) ?? null }))
}

/** Member identity comes from requirePlayer at the route; RLS also restricts the row. */
export async function fetchPlayerParticipationDetail(memberId: string, roundId: string): Promise<PlayerParticipationDetail | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roundId)) return null
  const db = await createClient()
  const { data, error } = await db.from("match_round_submissions")
    .select(`id, created_at, updated_at, cancelled_at, cancelled_by_staff, game_type_pref, gender_pref, availability, interest_tags, social_style, message, custom_answers, round:match_rounds!inner(${ROUND_COLUMNS})`)
    .eq("member_id", memberId)
    .eq("round_id", roundId)
    .is("round.deleted_at", null)
    .maybeSingle()
  if (error) throw new Error("Unable to load your participation record")
  if (!data || (data.round.purpose !== "registration" && !data.cancelled_at) || getSurveyWindowState(data.round) !== "open") return data
  const capacity = (await fetchRoundCapacities([roundId], db)).get(roundId)
  return capacity ? { ...data, round: { ...data.round, capacity } } : data
}
