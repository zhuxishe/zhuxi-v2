import { getTodayInTokyo } from "@/lib/member-master/birth-date"
import { requirePlayer } from "@/lib/auth/player"
import { fetchMatchDetail } from "@/lib/queries/matching"
import { fetchMyMatchCaptainVersions } from "@/lib/queries/matching-publications"
import { fetchReviewedMatchIds } from "@/lib/queries/reviews"
import { fetchGroupMemberNames } from "@/lib/queries/group-members"
import { getTranslations, getLocale } from "next-intl/server"
import { formatPublishedMatchSlot, publishedMatchTitle, publishedMultiGroupTitle } from "@/lib/matching/publication-display"
import { ArrowLeft } from "lucide-react"
import Link from "next/link"
import { notFound } from "next/navigation"
import { MatchDetailCard } from "@/components/player/MatchDetailCard"
import { CancellationStatus } from "@/components/player/CancellationStatus"
import { CancelRequestForm } from "@/components/player/CancelRequestForm"

type Params = Promise<{ id: string }>

export default async function MatchDetailPage({ params }: { params: Params }) {
  const { id } = await params
  const player = await requirePlayer()
  const t = await getTranslations("playerMatches")
  const locale = await getLocale()
  const [match, reviewedIds, captainVersions] = await Promise.all([
    fetchMatchDetail(id, player.memberId),
    fetchReviewedMatchIds(player.memberId),
    fetchMyMatchCaptainVersions(),
  ])

  if (!match) notFound()

  const groupMembers = match.group_members as string[] | null
  const isGroup = Array.isArray(groupMembers) && groupMembers.length > 0

  // 组匹配：解析组员名字（排除自己）
  const otherIds = isGroup ? groupMembers.filter((id) => id !== player.memberId) : []
  const groupNames = isGroup ? await fetchGroupMemberNames(otherIds) : []

  const partner = isGroup
    ? { name: publishedMultiGroupTitle(match.group_number), hobbyTags: [] as string[], gameTypePref: null, scenarioThemeTags: [] as string[], expressionStyleTags: [] as string[], groupRoleTags: [] as string[] }
    : extractPartner(match, player.memberId)

  const session = unwrap(match.session)
  const canCancel = match.status !== "cancelled" && !match.cancellation_status

  // 预解析翻译字符串（不能把函数传给 client 组件）
  const labels = {
    partner: t("partner"),
    unknown: t("unknown"),
    interests: t("interests"),
    socialStyle: t("socialStyle"),
    gameType: t("gameType"),
    review: t("review"),
    reviewed: t("reviewed"),
    groupMembers: t("groupMembers"),
    requestCancel: t("requestCancel"),
    cancelHelpLabel: t("cancelHelpLabel"),
    cancelHelpDescription: t("cancelHelpDescription"),
    cancelFormTitle: t("cancelFormTitle"),
    cancelReasonPlaceholder: t("cancelReasonPlaceholder"),
    cancelBack: t("cancelBack"),
    confirmCancel: t("confirmCancel"),
    submitting: t("submitting"),
    recommendedTime: t("recommendedTime"),
    matchEnded: t("matchEnded"),
    publicationChanged: t("publicationChanged"),
    saveFailed: t("saveFailed"),
  }

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href="/app/matches#matching"
            className="rounded-full p-1.5 hover:bg-muted transition-colors"
          >
            <ArrowLeft className="size-5" />
          </Link>
          <h1 className="heading-display text-xl">{t("detailTitle")}</h1>
        </div>
        {canCancel && (
          <CancelRequestForm matchId={match.id} publicationVersion={Number(session?.publication_version)} labels={labels} />
        )}
      </div>

      <MatchDetailCard
        partner={partner}
        isCaptain={match.status === "confirmed" && match.publication_version > 0 && captainVersions.get(match.id) === match.publication_version}
        sessionName={publishedMatchTitle(session)}
        recommendedTime={formatPublishedMatchSlot(match.best_slot, locale) ?? t("timePending")}
        today={getTodayInTokyo()}
        recommendedSlot={match.best_slot}
        sharedAvailability={match.sharedAvailability}
        ended={match.status === "cancelled"}
        reviewed={reviewedIds.has(match.id)}
        matchId={match.id}
        isGroup={isGroup}
        groupMemberNames={groupNames.map((g) => g.name)}
        labels={labels}
      />

      {match.cancellation_status && (
        <CancellationStatus
          status={match.cancellation_status}
          cancelPending={t("cancelPending")}
          cancelPendingHint={t("cancelPendingHint")}
          cancelApproved={t("cancelApproved")}
          cancelRejected={t("cancelRejected")}
          cancelRejectedHint={t("cancelRejectedHint")}
        />
      )}
    </div>
  )
}

function unwrap(v: unknown) {
  return (Array.isArray(v) ? v[0] : v) as Record<string, unknown> | undefined
}

function extractPartner(m: Record<string, unknown>, myId: string) {
  const memberA = unwrap(m.member_a)
  const memberB = unwrap(m.member_b)
  const isA = (memberA?.id as string) === myId
  const other = isA ? memberB : memberA
  const identity = unwrap(other?.member_identity)
  const interests = unwrap(other?.member_interests)
  const personality = unwrap(other?.member_personality)

  return {
    name: String(identity?.full_name ?? identity?.nickname ?? ""),
    hobbyTags: asStringArray(identity?.hobby_tags),
    gameTypePref: (interests?.game_type_pref as string) ?? null,
    scenarioThemeTags: asStringArray(interests?.scenario_theme_tags),
    expressionStyleTags: asStringArray(personality?.expression_style_tags),
    groupRoleTags: asStringArray(personality?.group_role_tags),
  }
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []
}
