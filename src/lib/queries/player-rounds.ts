import { fetchRoundCapacities } from "./round-capacities"
import type { PlayerCapacityRound } from "@/lib/matching/registration-capacity"
import { requirePlayer } from "@/lib/auth/player"
import { filterSubmittableRounds } from "@/lib/matching/round-submission-access"
import { getRoundPurpose } from "@/lib/matching/round-config"
import { createClient } from "@/lib/supabase/server"
import { getSurveyWindowState } from "@/lib/matching/survey-window"

/** All available entries have their own URL; selecting one never switches rounds. */
export async function fetchPlayerRounds(now = new Date()): Promise<PlayerCapacityRound[]> {
  const db = await createClient()
  const { data, error } = await db.from("match_rounds").select("*")
    .is("deleted_at", null)
    .eq("status", "open").lte("survey_start", now.toISOString()).gt("survey_end", now.toISOString())
    .order("survey_end", { ascending: true }).limit(100)
  if (error) throw new Error("Unable to load current matching activities")
  const rounds = (data ?? []).filter((round) => getSurveyWindowState(round, now) === "open")
  const actionable = rounds.filter((round) => getRoundPurpose(round.purpose) !== "announcement")
  if (!actionable.length) return rounds
  const player = await requirePlayer()
  const access = await filterSubmittableRounds(actionable, player.memberId)
  if (access.error) throw new Error(access.error)
  const allowed = new Set(access.rounds.map((round) => round.id))
  const capacities = await fetchRoundCapacities([...allowed], db)
  return rounds.filter((round) => getRoundPurpose(round.purpose) === "announcement" || allowed.has(round.id))
    .map((round) => capacities.has(round.id) ? { ...round, capacity: capacities.get(round.id) } : round)
}

export async function fetchPlayerRound(id: string): Promise<PlayerCapacityRound | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null
  const db = await createClient()
  const { data, error } = await db.from("match_rounds").select("*").eq("id", id).is("deleted_at", null).maybeSingle()
  if (error) throw new Error("Unable to load matching activity")
  if (!data || data.status !== "open" || data.purpose === "announcement") return data
  const capacity = (await fetchRoundCapacities([id], db)).get(id)
  return capacity ? { ...data, capacity } : data
}

export async function fetchSubmittedRoundIds(memberId: string, roundIds: string[]): Promise<string[]> {
  if (!roundIds.length) return []
  const db = await createClient()
  const { data, error } = await db.from("match_round_submissions").select("round_id")
    .eq("member_id", memberId).in("round_id", roundIds).is("cancelled_at", null)
  if (error) throw new Error("Unable to load your submissions")
  return (data ?? []).map((submission) => submission.round_id)
}
