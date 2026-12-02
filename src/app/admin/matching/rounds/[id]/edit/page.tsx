import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { requireAdmin } from "@/lib/auth/admin"
import { createClient } from "@/lib/supabase/server"
import { fetchRound, fetchRoundSubmissionCounts, fetchRoundHasSession } from "@/lib/queries/rounds"
import { getRoundPurpose, normalizeRoundConfig, ROUND_SETUP_ERROR } from "@/lib/matching/round-config"
import { formatTokyoDateTimeLocal } from "@/lib/player-activity/tokyo-datetime"
import { AdminTopBar } from "@/components/admin/AdminTopBar"
import { fetchRoundAudience } from "@/lib/matching/round-audience-service"
import { RoundAudiencePanel } from "@/components/admin/round-content/RoundAudiencePanel"
import { RoundContentEditor } from "@/components/admin/round-content/RoundContentEditor"
import { capacitySaveError } from "@/lib/matching/admin-registration-capacity"

export default async function RoundEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const admin = await requireAdmin()
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  const round = await fetchRound(id).catch(() => null)
  if (!round) notFound()
  const supported = "purpose" in round && "content_config" in round && "config_revision" in round
  const [counts, hasSession, audience, capacity] = supported ? await Promise.all([
    fetchRoundSubmissionCounts(id), fetchRoundHasSession(id), fetchRoundAudience(id).catch(() => null),
    db.rpc("get_round_registration_capacities", { p_round_ids: [id] }).maybeSingle(),
  ]) : [{ total: 0, active: 0 }, false, null, null]
  const capacityError = capacity?.error ? capacitySaveError(capacity.error) ?? "暂时无法读取报名人数上限，请刷新后重试。" : undefined
  const initial = {
    roundName: round.round_name, purpose: getRoundPurpose(round.purpose),
    surveyStart: formatTokyoDateTimeLocal(round.survey_start), surveyEnd: formatTokyoDateTimeLocal(round.survey_end),
    activityStart: round.activity_start, activityEnd: round.activity_end,
    contentConfig: normalizeRoundConfig(round.content_config),
  }
  return <div>
    <AdminTopBar admin={admin} title="内容与问卷编辑" />
    <div className="space-y-5 p-4 sm:p-6">
      <Link href={`/admin/matching/rounds/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground"><ArrowLeft className="size-4" />返回轮次详情</Link>
      {supported && getRoundPurpose(round.purpose) !== "announcement" && <RoundAudiencePanel roundId={id} initial={audience} />}
      {supported ? <RoundContentEditor key={id} roundId={id} initial={initial} revision={round.config_revision} locked={counts.total > 0 || hasSession || round.status === "matched"} status={round.status} canDelete={admin.role === "super_admin"} adminAccount={user?.email ?? ""} hasMatches={hasSession}
        initialCapacity={capacity?.data?.capacity ?? null} registeredCount={capacity?.data?.registered_count ?? counts.active} capacityError={capacityError} /> : <p role="alert" className="rounded-xl border bg-card p-5 text-sm">{ROUND_SETUP_ERROR}</p>}
    </div>
  </div>
}
