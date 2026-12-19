import { sanitizePostgrestValue } from "@/lib/sanitize"
import { createClient } from "@/lib/supabase/server"
import { isMissingLargeActivityCoverAspectRatioColumn, resolveLargeActivityCoverAspectRatio } from "./cover-aspect-ratio"
import {
  buildLargeActivitySections,
  buildSocialScriptSections,
  mapLargeActivityRow,
  mapPlayerScriptRow,
  normalizePlayerActivityLocale,
  selectLargeActivitiesForHome,
  selectLatestCompletedLargeActivityId,
  sortSocialScriptsForHome,
} from "./selection"
import type {
  LargeActivitySummary,
  PlayerActivitySettings,
  PlayerScriptLibraryFilters,
  PlayerScriptLibraryPage,
  PlayerScriptSummary,
} from "./types"

const DEFAULT_LARGE_HOME_LIMIT = 2
const DEFAULT_SOCIAL_HOME_LIMIT = 5
const DEFAULT_LIBRARY_PAGE_SIZE = 24
const MAX_LIBRARY_PAGE_SIZE = 48
const LARGE_ACTIVITY_DATE_BATCH_SIZE = 500

const LARGE_ACTIVITY_COLUMNS = "id, source_key, title, title_ja, summary, summary_ja, content, content_ja, cover_url, gallery_urls, start_at, end_at, event_date, location, location_ja, fee_note, fee_note_ja, capacity_note, capacity_note_ja, registration_url, registration_status, registration_deadline, registration_label, status, tags, show_on_player_home, player_home_order, pin_in_player_library, player_library_order, created_at" as const
const LARGE_ACTIVITY_CARD_COLUMNS = `${LARGE_ACTIVITY_COLUMNS}, organizer_name` as const
const LARGE_ACTIVITY_COVER_COLUMNS = `${LARGE_ACTIVITY_COLUMNS}, cover_aspect_ratio` as const
const LARGE_ACTIVITY_DETAIL_COLUMNS = `${LARGE_ACTIVITY_COVER_COLUMNS}, registration_round_id` as const

export const PLAYER_SCRIPT_SUMMARY_COLUMNS = "id, title, title_ja, author, cover_url, genre_tags, player_count_min, player_count_max, duration_minutes, budget, location, created_at, is_featured, is_social_script, show_on_player_activity, player_activity_order, pin_in_social_library, social_library_order" as const

function clampHomeLimit(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value)
    ? Math.min(12, Math.max(0, value))
    : fallback
}

function positiveInteger(value: unknown, fallback: number, maximum = Number.MAX_SAFE_INTEGER) {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? Math.min(value, maximum)
    : fallback
}

function mapLargeRows(rows: unknown[] | null, locale: string): LargeActivitySummary[] {
  const normalizedLocale = normalizePlayerActivityLocale(locale)
  return (rows ?? [])
    .map((row) => mapLargeActivityRow(row as Record<string, unknown>, normalizedLocale))
    .filter((activity): activity is LargeActivitySummary => activity !== null)
}

function mapScriptRows(rows: unknown[] | null, locale: string): PlayerScriptSummary[] {
  const normalizedLocale = normalizePlayerActivityLocale(locale)
  return (rows ?? [])
    .map((row) => mapPlayerScriptRow(row as Record<string, unknown>, normalizedLocale))
    .filter((script): script is PlayerScriptSummary => script !== null)
}

export async function fetchPlayerActivitySettings(): Promise<PlayerActivitySettings> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("player_activity_settings")
    .select("large_activities_enabled, social_scripts_enabled, script_library_enabled, large_home_limit, social_home_limit")
    .eq("id", 1)
    .single()

  if (error) throw error
  return {
    largeActivitiesEnabled: data.large_activities_enabled,
    socialScriptsEnabled: data.social_scripts_enabled,
    scriptLibraryEnabled: data.script_library_enabled,
    largeHomeLimit: clampHomeLimit(data.large_home_limit, DEFAULT_LARGE_HOME_LIMIT),
    socialHomeLimit: clampHomeLimit(data.social_home_limit, DEFAULT_SOCIAL_HOME_LIMIT),
  }
}

function isMissingActivityColumn(error: { code: string; message: string } | null, column: string): boolean {
  return (error?.code === "42703" || error?.code === "PGRST204") && error.message.includes(column)
}

async function fetchPlayerLargeActivities(
  locale: string,
  homeLimit?: number,
  includeRegistrationRound = false,
): Promise<LargeActivitySummary[]> {
  if (homeLimit === 0) return []
  const supabase = await createClient()
  const read = (withOrganizer: boolean, withRound: boolean) => {
    const base = withOrganizer ? LARGE_ACTIVITY_CARD_COLUMNS : LARGE_ACTIVITY_COLUMNS
    const columns = withRound ? `${base}, registration_round_id` as const : base
    const query = supabase.from("past_event_reviews").select(columns)
      .eq("is_player_visible", true)
      .is("archived_at", null)

    if (homeLimit !== undefined) {
      return query.eq("show_on_player_home", true)
        .eq("status", "published")
        .order("player_home_order", { ascending: true })
        .order("event_date", { ascending: false, nullsFirst: false })
        .order("id", { ascending: true })
        .limit(homeLimit)
    }

    return query.in("status", ["published", "cancelled"])
      .order("player_library_order", { ascending: true })
      .order("start_at", { ascending: false, nullsFirst: false })
      .order("event_date", { ascending: false, nullsFirst: false })
      .order("id", { ascending: true })
  }
  // On older schemas, drop only the missing field so the other one still works.
  let withOrganizer = true
  let withRound = includeRegistrationRound
  for (;;) {
    const { data, error } = await read(withOrganizer, withRound)
    if (!error) return mapLargeRows(data, locale)
    if (withOrganizer && isMissingActivityColumn(error, "organizer_name")) withOrganizer = false
    else if (withRound && isMissingActivityColumn(error, "registration_round_id")) withRound = false
    else throw error
  }
}

async function fetchLatestCompletedPlayerLargeActivityId(now: Date): Promise<string | null> {
  const supabase = await createClient()
  const activities: Pick<LargeActivitySummary, "id" | "status" | "startAt" | "endAt" | "eventDate">[] = []
  for (let offset = 0; ; offset += LARGE_ACTIVITY_DATE_BATCH_SIZE) {
    const { data, error } = await supabase
      .from("past_event_reviews")
      .select("id, start_at, end_at, event_date")
      .eq("is_player_visible", true)
      .eq("status", "published")
      .is("archived_at", null)
      .order("id", { ascending: true })
      .range(offset, offset + LARGE_ACTIVITY_DATE_BATCH_SIZE - 1)
    if (error) throw error

    for (const row of data) {
      activities.push({
        id: row.id,
        status: "published",
        startAt: row.start_at,
        endAt: row.end_at,
        eventDate: row.event_date,
      })
    }
    if (data.length < LARGE_ACTIVITY_DATE_BATCH_SIZE) break
  }
  return selectLatestCompletedLargeActivityId(activities, now)
}

async function fetchPlayerScripts(
  locale: string,
  options: { socialOnly?: boolean; homeOnly?: boolean; limit?: number } = {},
): Promise<PlayerScriptSummary[]> {
  if (options.limit !== undefined && options.limit <= 0) return []
  const supabase = await createClient()
  let query = supabase
    .from("scripts")
    .select(PLAYER_SCRIPT_SUMMARY_COLUMNS)
    .eq("is_player_visible", true)
    .is("archived_at", null)

  if (options.socialOnly) query = query.eq("is_social_script", true)
  if (options.homeOnly) query = query.eq("show_on_player_activity", true)

  query = query
    .order(options.homeOnly ? "player_activity_order" : "social_library_order", { ascending: true })
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })

  if (options.limit !== undefined) query = query.limit(options.limit)
  const { data, error } = await query
  if (error) throw error
  return mapScriptRows(data, locale)
}

export async function fetchPlayerActivityHub(
  locale: string,
  now = new Date(),
  options: { largeLimit?: number; includeRegistrationRound?: boolean } = {},
) {
  const settings = await fetchPlayerActivitySettings()
  const requestedLargeLimit = options.largeLimit === undefined
    ? settings.largeHomeLimit
    : clampHomeLimit(options.largeLimit, settings.largeHomeLimit)
  const largeLimit = Math.min(requestedLargeLimit, settings.largeHomeLimit)

  const [largeActivities, socialScripts] = await Promise.all([
    settings.largeActivitiesEnabled
      ? fetchPlayerLargeActivities(locale, largeLimit, options.includeRegistrationRound)
      : Promise.resolve([]),
    settings.socialScriptsEnabled
      ? fetchPlayerScripts(locale, {
        socialOnly: true,
        homeOnly: true,
        limit: settings.socialHomeLimit,
      })
      : Promise.resolve([]),
  ])

  return {
    settings,
    largeActivities: selectLargeActivitiesForHome(largeActivities, now, largeLimit),
    socialScripts: sortSocialScriptsForHome(socialScripts, settings.socialHomeLimit),
  }
}

export async function fetchPlayerLargeActivityLibrary(locale: string, now = new Date()) {
  const settings = await fetchPlayerActivitySettings()
  if (!settings.largeActivitiesEnabled) return null
  const [activities, latestActivityId] = await Promise.all([
    fetchPlayerLargeActivities(locale),
    fetchLatestCompletedPlayerLargeActivityId(now),
  ])
  return { ...buildLargeActivitySections(activities, now), latestActivityId }
}

export async function fetchPlayerLargeActivity(id: string, locale: string, now = new Date()) {
  const settings = await fetchPlayerActivitySettings()
  if (!settings.largeActivitiesEnabled) return null

  const supabase = await createClient()
  const fetchDetail = <Columns extends string>(columns: Columns) => supabase
    .from("past_event_reviews")
    .select(columns)
    .eq("id", id)
    .eq("is_player_visible", true)
    .is("archived_at", null)
    .in("status", ["published", "cancelled"])
    .maybeSingle()

  async function fetchCompatibleDetail() {
    const withOrganizer = await fetchDetail(`${LARGE_ACTIVITY_DETAIL_COLUMNS}, organizer_name` as const)
    const detail = isMissingActivityColumn(withOrganizer.error, "organizer_name")
      ? await fetchDetail(LARGE_ACTIVITY_DETAIL_COLUMNS)
      : withOrganizer
    if (!detail.error) return detail
    if (isMissingLargeActivityCoverAspectRatioColumn(detail.error)) {
      return fetchDetail(LARGE_ACTIVITY_COLUMNS)
    }
    if (isMissingActivityColumn(detail.error, "registration_round_id")) {
      const previous = await fetchDetail(LARGE_ACTIVITY_COVER_COLUMNS)
      return previous.error && isMissingLargeActivityCoverAspectRatioColumn(previous.error)
        ? fetchDetail(LARGE_ACTIVITY_COLUMNS)
        : previous
    }
    return detail
  }

  const [detail, latestActivityId] = await Promise.all([
    fetchCompatibleDetail(),
    fetchLatestCompletedPlayerLargeActivityId(now),
  ])
  const { data, error } = detail
  if (error) throw error
  if (!data) return null
  const activity = mapLargeActivityRow(data, normalizePlayerActivityLocale(locale))
  if (!activity) return null
  const coverAspectRatio = resolveLargeActivityCoverAspectRatio(
    "cover_aspect_ratio" in data ? data.cover_aspect_ratio : undefined,
  )
  return { ...activity, coverAspectRatio, latestActivityId }
}

export async function fetchPlayerSocialLibrary(locale: string) {
  const settings = await fetchPlayerActivitySettings()
  if (!settings.socialScriptsEnabled) return null
  return buildSocialScriptSections(await fetchPlayerScripts(locale, { socialOnly: true }))
}

export async function fetchPlayerScriptLibrary(
  locale: string,
  filters: PlayerScriptLibraryFilters = {},
): Promise<PlayerScriptLibraryPage | null> {
  const settings = await fetchPlayerActivitySettings()
  if (!settings.scriptLibraryEnabled) return null

  const page = positiveInteger(filters.page, 1)
  const pageSize = positiveInteger(filters.pageSize, DEFAULT_LIBRARY_PAGE_SIZE, MAX_LIBRARY_PAGE_SIZE)
  const from = (page - 1) * pageSize
  const to = from + pageSize - 1
  const supabase = await createClient()
  let query = supabase
    .from("scripts")
    .select(PLAYER_SCRIPT_SUMMARY_COLUMNS, { count: "exact" })
    .eq("is_player_visible", true)
    .is("archived_at", null)

  const search = filters.search?.trim().slice(0, 80)
  if (search) {
    const safe = sanitizePostgrestValue(search)
    if (safe) query = query.or(`title.ilike.%${safe}%,author.ilike.%${safe}%,description.ilike.%${safe}%,location.ilike.%${safe}%`)
  }
  if (filters.genre) query = query.contains("genre_tags", [filters.genre])
  if (filters.headcount) {
    query = query
      .lte("player_count_min", filters.headcount)
      .gte("player_count_max", filters.headcount)
  }
  if (filters.duration) query = query.lte("duration_minutes", filters.duration)

  if (filters.sort === "recommended") {
    query = query
      .order("pin_in_social_library", { ascending: false })
      .order("social_library_order", { ascending: true })
  }
  query = query
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .range(from, to)

  const { data, error, count } = await query
  if (error) throw error
  const total = count ?? 0
  return {
    items: mapScriptRows(data, locale),
    total,
    page,
    pageSize,
    totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
  }
}
