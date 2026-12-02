import { getTranslations, getLocale } from "next-intl/server"
import { unstable_rethrow } from "next/navigation"
import { requirePlayer } from "@/lib/auth/player"
import { fetchPlayerMatches } from "@/lib/queries/matching"
import { fetchPlayerMatchHistory } from "@/lib/queries/player-history"
import { fetchReviewedMatchIds } from "@/lib/queries/reviews"
import { fetchGroupMemberNames } from "@/lib/queries/group-members"
import { fetchPlayerParticipationRecords } from "@/lib/queries/player-participation"
import { fetchPlayerRounds } from "@/lib/queries/player-rounds"
import { getRoundPurpose } from "@/lib/matching/round-config"
import { roundDisplayName } from "@/lib/matching/round-display"
import { PlayerMatchesSection } from "@/components/player/matches/PlayerMatchesSection"
import { PlayerOpenMatchingRound } from "@/components/player/matches/PlayerOpenMatchingRound"
import { PlayerParticipationRecords } from "@/components/player/profile/PlayerParticipationRecords"
import { fetchMyActivityReviewRounds } from "@/lib/activity-reviews/queries"
import { fetchMyMatchCaptainVersions, fetchMyMatchingPublications } from "@/lib/queries/matching-publications"

export default async function PlayerMatchesPage() {
  const player = await requirePlayer()
  const now = new Date()
  const initialNow = now.toISOString()
  const [t, locale, matches, history, reviewedIds, participation, reviewRounds, publications, captainVersions, rounds] = await Promise.all([
    getTranslations("playerMatches"),
    getLocale(),
    fetchPlayerMatches(player.memberId),
    fetchPlayerMatchHistory(player.memberId),
    fetchReviewedMatchIds(player.memberId),
    fetchPlayerParticipationRecords(player.memberId),
    fetchMyActivityReviewRounds(),
    fetchMyMatchingPublications(),
    fetchMyMatchCaptainVersions(),
    fetchPlayerRounds(now).catch((error) => {
      unstable_rethrow(error)
      console.error("[PlayerMatchesPage] open matching rounds", error)
      return []
    }),
  ])
  const submittedRoundIds = new Set(participation.filter((record) => !record.cancelled_at).map((record) => record.round.id))
  const openMatchingRounds = rounds.filter((round) => getRoundPurpose(round.purpose) === "matching" && !submittedRoundIds.has(round.id))
  const labels = {
    partner: t("partner"), interests: t("interests"), socialStyle: t("socialStyle"),
    gameType: t("gameType"), review: t("review"), reviewed: t("reviewed"),
    cancelBadgePending: t("cancelBadgePending"), cancelBadgeApproved: t("cancelBadgeApproved"),
    cancelBadgeRejected: t("cancelBadgeRejected"), matchEnded: t("matchEnded"),
    recommendedTime: t("recommendedTime"), timePending: t("timePending"),
  }
  const allGroupIds = new Set<string>()
  for (const match of [...matches, ...history]) {
    if (Array.isArray(match.group_members)) {
      for (const id of match.group_members) if (id !== player.memberId) allGroupIds.add(id)
    }
  }
  const groupNames = await fetchGroupMemberNames([...allGroupIds])

  return <div className="space-y-6 px-4 pb-7 pt-6">
    <header>
      <h1 className="heading-display text-[2rem] font-semibold leading-tight tracking-tight">{t("pageTitle")}</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{t("pageDescription")}</p>
    </header>
    {openMatchingRounds.length > 0 && (
      <section aria-labelledby="open-matching-title" className="space-y-2 has-[ul:empty]:hidden">
        <h2 id="open-matching-title" className="text-base font-semibold tracking-tight">{t("openMatchingTitle")}</h2>
        <ul className="space-y-2">
          {openMatchingRounds.map((round) => (
            <PlayerOpenMatchingRound
              key={round.id}
              initialNow={initialNow}
              round={{
                id: round.id,
                title: roundDisplayName(round, locale),
                capacity: round.capacity,
                status: round.status,
                survey_start: round.survey_start,
                survey_end: round.survey_end,
              }}
            />
          ))}
        </ul>
      </section>
    )}
    <PlayerMatchesSection
      matches={matches} history={history} memberId={player.memberId}
      captainVersions={captainVersions}
      nameMap={new Map(groupNames.map((member) => [member.id, member.name]))}
      reviewedIds={reviewedIds} dateFmt={locale === "ja" ? "ja-JP" : "zh-CN"} labels={labels}
      copy={{ title: t("matchingTitle"), description: t("matchingDescription"), empty: t("matchingEmpty"), historyTitle: t("historyTitle") }}
      publications={publications}
      publicationLabels={{ unmatched: t("publicationUnmatched"), waiting: t("publicationWaiting"), withdrawn: t("publicationWithdrawn"), cancelled: t("publicationCancelled"), staffMessage: t("staffMessage") }}
    />
    <PlayerParticipationRecords records={participation} reviewRounds={reviewRounds} initialNow={initialNow} />
  </div>
}
