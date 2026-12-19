import Link from "next/link"
import { formatAdminDateTime } from "@/lib/admin-datetime"
import { actorLabel, isReviewDecision, reviewAction } from "@/lib/member-master/review-history"
import type { ReviewPage } from "@/lib/queries/member-review-history"
import { formatMemberValue } from "./member-center-utils"

export function ReviewHistory({ history, registeredAt, memberId }: {
  history: ReviewPage | null; registeredAt?: string | null; memberId: string
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">审核历史</h2>
        <Link href={`/admin/members/${memberId}?tab=audit`} className="text-sm text-primary hover:underline">查看完整变更审计</Link>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">按日本时间从新到旧排列。忽略和恢复待处理不改变审批结果。</p>
      {history ? (
        <ol className="ml-1.5 mt-5 space-y-5 border-l border-border">
          {history.items.map((event) => (
            <li key={String(event.id ?? event.event_id)} className="relative pl-5">
              <span aria-hidden="true" className="absolute -left-[5px] top-2 size-2.5 rounded-full bg-primary ring-4 ring-card" />
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 className="font-semibold">{reviewAction(event)}</h3>
                {isReviewDecision(event) && <span className="text-sm text-muted-foreground">
                  {formatMemberValue(event.before_values?.status, "member_status")} → {formatMemberValue(event.after_values?.status, "member_status")}
                </span>}
                <span className="text-xs text-muted-foreground">#{String(event.id ?? event.event_id)}</span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{formatAdminDateTime(event.created_at)} · {actorLabel(event)}</p>
              {event.action_type !== "onboarding_submitted" && <p className="mt-2 whitespace-pre-wrap break-words text-sm">原因　{event.reason || "未记录"}</p>}
              {event.restored_from_event_id != null && <p className="mt-1 text-xs text-muted-foreground">纠正所依据的历史事件 #{String(event.restored_from_event_id)}</p>}
            </li>
          ))}
          {registeredAt && history.page >= history.totalPages && (
            <li className="relative pl-5">
              <span aria-hidden="true" className="absolute -left-[5px] top-2 size-2.5 rounded-full bg-muted-foreground ring-4 ring-card" />
              <h3 className="font-semibold">注册登录账号</h3>
              <p className="mt-1 text-sm text-muted-foreground">{formatAdminDateTime(registeredAt)} · 当前绑定的账号</p>
            </li>
          )}
        </ol>
      ) : <p role="alert" className="mt-4 text-sm text-amber-800">审核历史未能完整读取，请刷新后再试。</p>}
      {history?.total === 0 && <p className="mt-4 text-sm text-muted-foreground">尚无可核实的申请或审核记录。</p>}
    </section>
  )
}
