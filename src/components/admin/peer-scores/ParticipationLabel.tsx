import type { PeerParticipationStatus } from "@/types/member-peer-score-detail"

const LABELS: Record<PeerParticipationStatus, string> = {
  participated: "计入参与",
  cancelled: "不计参与 · 已取消",
  not_ended: "不计参与 · 未结束",
  unmatched: "不计参与 · 未匹配",
  not_played: "不计参与 · 未成行",
  excluded: "不计参与 · 已移出",
  not_registered: "不计参与 · 未报名",
  draft: "不计参与 · 草稿",
}

export function ParticipationLabel({ status }: { status?: PeerParticipationStatus }) {
  if (status === undefined) return null
  const color = status === "participated" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
  return <span className={`rounded-full px-2 py-1 font-medium ${color}`}>{LABELS[status]}</span>
}
