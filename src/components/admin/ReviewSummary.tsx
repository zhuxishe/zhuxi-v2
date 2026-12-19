import Link from "next/link"
import { ArrowUpRight } from "lucide-react"
import { formatAdminDateTime } from "@/lib/admin-datetime"
import { actorLabel, reviewAction } from "@/lib/member-master/review-history"
import { memberReviewStatus, REVIEW_LABELS } from "@/lib/member-master/review-status"
import type { Member360 } from "@/types"
import type { ReviewIgnore, ReviewPage } from "@/lib/queries/member-review-history"

type Props = { data: Member360; history: ReviewPage | null; ignore?: ReviewIgnore | null }

export function ReviewSummary({ data, history, ignore }: Props) {
  const { member, interviewEvaluations } = data
  const current = memberReviewStatus({ ...member, hasIdentity: !!data.identity, ignored: ignore === undefined ? null : !!ignore })
  const latest = history?.latest
  const visibleIgnore = current === "ignored" ? ignore : null
  const action = latest ? reviewAction(latest) : null
  const actor = visibleIgnore ? visibleIgnore.actor_name : latest && actorLabel(latest)
  const when = visibleIgnore ? visibleIgnore.ignored_at : latest?.created_at
  const reason = visibleIgnore ? visibleIgnore.reason : latest?.reason
  const url = `/admin/members/${member.memberId}`
  const priorOnly = latest && latest.after_values?.status !== member.status
  return (
    <section className="rounded-xl border border-primary/20 bg-card p-4 sm:p-5" aria-labelledby="review-summary">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="review-summary" className="font-semibold">最近审核结果</h2>
        <Link className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline" href={url + "?tab=history"}>
          查看全部审核历史 <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 lg:grid-cols-4">
        <div><p className="text-xs text-muted-foreground">当前状态</p><p className="mt-1 font-medium">{current ? REVIEW_LABELS[current] : "待核实"}</p></div>
        <div><p className="text-xs text-muted-foreground">操作人员</p><p className="mt-1 break-all text-sm">{actor || "—"}</p></div>
        <div><p className="text-xs text-muted-foreground">操作时间（日本时间）</p><p className="mt-1 text-sm tabular-nums">{formatAdminDateTime(when)}</p></div>
        <div><p className="text-xs text-muted-foreground">面试评估</p><Link href={url + "?tab=application"} className="mt-1 inline-block text-sm text-primary hover:underline">
          {interviewEvaluations.length ? `查看 ${interviewEvaluations.length} 份评估` : "暂无评估记录"}</Link></div>
      </div>
      {!history && <p role="alert" className="mt-3 text-sm text-amber-800">审核历史未能完整读取，请刷新核对。</p>}
      {ignore === undefined && <p role="alert" className="mt-3 text-sm text-amber-800">忽略状态读取失败，暂时无法审批。</p>}
      {visibleIgnore || latest ? (
        <div className="mt-4 rounded-lg bg-muted/50 px-3 py-2.5 text-sm">
          <span className="font-medium">{visibleIgnore ? "忽略原因" : `${priorOnly ? "上次记录 · " : ""}${action} · 原因`}</span>
          <span className="ml-2 whitespace-pre-wrap break-words">{reason?.trim() || "未记录"}</span>
        </div>
      ) : history && <p className="mt-4 border-t pt-3 text-sm text-muted-foreground">暂无可核实的审批决定。</p>}
      {visibleIgnore && <p className="mt-2 text-sm text-muted-foreground">当前不在待处理名单中。<Link className="text-primary underline" href="/admin/members/pending#ignored-applications">查看已忽略申请</Link></p>}
    </section>
  )
}
