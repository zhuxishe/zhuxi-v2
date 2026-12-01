import { createClient } from "@/lib/supabase/server"
import type { MatchingPublication } from "@/lib/matching/publication-display"

/** The RPC derives the member from the authenticated session and exposes no draft roster. */
export async function fetchMyMatchingPublications(): Promise<MatchingPublication[]> {
  const db = await createClient()
  const { data, error } = await db.rpc("get_my_matching_publications")
  if (error) throw new Error("Unable to load your matching publication status")
  if (!Array.isArray(data)) throw new Error("Invalid matching publication status")
  return data as unknown as MatchingPublication[]
}

/** A result ID may be reused after withdrawal. Bind each assignment to its publication. */
export async function fetchMyMatchCaptainVersions(): Promise<Map<string, number>> {
  const db = await createClient()
  const { data, error } = await db.rpc("get_my_match_captain_results")
  if (error || !Array.isArray(data)) {
    console.error("[matching] Unable to load your captain assignments", error?.code)
    return new Map()
  }
  const versions = new Map<string, number>()
  for (const item of data) {
    if (item && typeof item === "object" && !Array.isArray(item) && typeof item.result_id === "string"
      && typeof item.publication_version === "number" && Number.isSafeInteger(item.publication_version) && item.publication_version > 0) {
      versions.set(item.result_id, item.publication_version)
    }
  }
  return versions
}
