import Link from "next/link"
import type { AdminSatisfactionOverviewRow, AdminSatisfactionResult } from "@/lib/activity-satisfaction/types"
import { formatAdminDateTime } from "@/lib/admin-datetime"

const percent = (part: number, whole: number) => whole > 0 ? `${Math.round(part * 100 / whole)}%` : "—"
/** Fewer than five ratings, or under half of the participants, is too little to judge. */
export const satisfactionSampleIsSmall = (row: Pick<AdminSatisfactionOverviewRow, "ratedCount" | "participantCount">) =>
  row.ratedCount < 5 || row.ratedCount * 2 < row.participantCount
const cell = "px-3 py-3 align-top"
/** A matching activity ends at the close of its last day, stored as the next midnight; show that last day. */
export function satisfactionEndLabel(row: Pick<AdminSatisfactionOverviewRow, "kind" | "endedAt">) {
  if (!row.endedAt || !Number.isFinite(Date.parse(row.endedAt))) return "未设置"
  return row.kind === "matching" ? formatAdminDateTime(new Date(Date.parse(row.endedAt) - 1000).toISOString(), "未设置").slice(0, 10) : formatAdminDateTime(row.endedAt, "未设置")
}

/** One row per activity that collects ratings, newest first. Totals only. */
export function SatisfactionOverview({ result }: { result: AdminSatisfactionResult<AdminSatisfactionOverviewRow[]> }) {
  const rows = result.status === "ready" ? result.data : null
  return <main className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
    <header>
      <p className="text-xs font-medium text-primary">玩家对活动本身的评价</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">活动满意度</h1>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">按活动结束时间从新到旧排列。大型活动和匹配活动问的问题不同，请分开比较。此页只有汇总数字，点活动名称查看标签和文字意见。</p>
    </header>
    {!rows ? <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm leading-6 text-amber-950">满意度总览的数据库升级尚未就绪。单场活动的满意度仍可在“活动互评”里查看。</div>
      : rows.length === 0 ? <p className="rounded-xl border border-dashed border-border bg-card px-5 py-14 text-center text-sm text-muted-foreground">还没有收集满意度的活动。2026 年 12 月 23 日之后新建的活动会出现在这里。</p>
      : <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground"><tr>
            <th className="px-3 py-2.5 font-medium">活动</th><th className="px-3 py-2.5 font-medium">类型</th><th className="px-3 py-2.5 font-medium">结束时间</th>
            <th className="px-3 py-2.5 text-right font-medium">平均分</th><th className="px-3 py-2.5 text-right font-medium">参评</th>
            <th className="px-3 py-2.5 text-right font-medium">1–2 星</th><th className="px-3 py-2.5 text-right font-medium">未成行</th>
          </tr></thead>
          <tbody className="divide-y divide-border">{rows.map((row) => <tr key={row.roundId}>
            <td className={cell}><Link href={`/admin/activity-reviews?roundId=${encodeURIComponent(row.roundId)}`} className="font-medium text-primary hover:underline">{row.roundName || "未命名活动"}</Link>
              {row.isTest ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">测试</span> : null}</td>
            <td className={cell}>{row.kind === "matching" ? "匹配活动" : "大型活动"}</td>
            <td className={`${cell} whitespace-nowrap text-muted-foreground`}>{satisfactionEndLabel(row)}</td>
            <td className={`${cell} text-right tabular-nums`}>{row.average === null ? <span className="text-muted-foreground">—</span> : <span className="font-semibold">{row.average.toFixed(1)}</span>}
              {row.ratedCount > 0 && satisfactionSampleIsSmall(row) ? <span className="mt-0.5 block text-xs font-normal text-amber-700">样本不足</span> : null}</td>
            <td className={`${cell} text-right tabular-nums`}>{row.ratedCount} / {row.participantCount}<span className="mt-0.5 block text-xs text-muted-foreground">{percent(row.ratedCount, row.participantCount)}</span></td>
            <td className={`${cell} text-right tabular-nums`}>{row.lowCount}<span className="mt-0.5 block text-xs text-muted-foreground">{percent(row.lowCount, row.ratedCount)}</span></td>
            <td className={`${cell} text-right tabular-nums`}>{row.kind === "matching" ? <>{row.notPlayedCount}
              {row.pendingCount > 0 ? <Link href="/admin/activity-reviews/not-played" className="mt-0.5 block text-xs font-medium text-amber-700 hover:underline">{row.pendingCount} 条待确认</Link> : null}</> : <span className="text-muted-foreground">—</span>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
  </main>
}
