"use client"

import type { AdminActivitySatisfaction, DecideNotPlayedAction } from "@/lib/activity-satisfaction/types"
import { activitySatisfactionCopy } from "@/lib/activity-satisfaction/copy"
import { formatAdminDateTime } from "@/lib/admin-datetime"
import Link from "next/link"
import { ActivityNotPlayedList } from "./ActivityNotPlayedList"

const STARS = [5, 4, 3, 2, 1] as const
const percent = (part: number, whole: number) => whole > 0 ? `${Math.round(part * 100 / whole)}%` : "—"

/** Satisfaction with the activity itself. Never mixed into anyone's peer score. */
export function ActivitySatisfactionPanel({ roundId, data, canManage, decideAction, onSaved }: {
  roundId: string; data: AdminActivitySatisfaction; canManage: boolean; decideAction?: DecideNotPlayedAction; onSaved?: () => void
}) {
  const tagLabels = activitySatisfactionCopy("zh").tags
  const sample = data.ratedCount < 5 || data.ratedCount * 2 < data.participantCount
  return <section aria-label="活动满意度" className="space-y-5 rounded-xl border border-border bg-card p-5">
    <div>
      <h2 className="font-semibold">{data.kind === "matching" ? "匹配满意度" : "活动满意度"}</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">玩家对{data.kind === "matching" ? "本次匹配体验" : "活动本身"}的 1–5 星评价，选填，与玩家之间的互评分开统计。
        {data.canViewNames ? "你是超级管理员，可以看到每条评价的提交人。" : "这里只显示汇总和不带姓名的意见。"}</p>
      <p className="mt-1 flex flex-wrap gap-x-4 text-sm"><Link href="/admin/activity-reviews/satisfaction" className="font-medium text-primary hover:underline">对比所有活动</Link>
        {data.kind === "matching" ? <Link href="/admin/activity-reviews/not-played" className="font-medium text-primary hover:underline">所有活动的未成行申报</Link> : null}</p>
    </div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Metric label="平均分" value={data.average === null ? "—" : data.average.toFixed(1)} />
      <Metric label="参评人数" value={`${data.ratedCount} / ${data.participantCount}`} hint={`参评率 ${percent(data.ratedCount, data.participantCount)}`} />
      <Metric label="1–2 星" value={String(data.lowCount)} hint={`占 ${percent(data.lowCount, data.ratedCount)}`} />
      <Metric label="未成行申报" value={String(data.notPlayed.length)} hint={data.kind === "matching" ? "不计入平均分" : "仅匹配活动"} />
    </div>
    {data.ratedCount > 0 && sample ? <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-950">样本不足：不到 5 份或参评率不到一半，平均分仅供参考。</p> : null}
    {data.ratedCount === 0 ? <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">还没有玩家打分。</p> : <>
      <div className="space-y-1.5" aria-label="星级分布">
        {STARS.map((stars) => <div key={stars} className="flex items-center gap-3 text-xs">
          <span className="w-8 shrink-0 tabular-nums text-muted-foreground">{stars} 星</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: percent(data.distribution[stars], data.ratedCount) }} /></div>
          <span className="w-6 shrink-0 text-right tabular-nums">{data.distribution[stars]}</span>
        </div>)}
      </div>
      {data.tags.length > 0 ? <div className="overflow-x-auto"><table className="w-full min-w-72 text-left text-sm">
        <thead className="text-xs text-muted-foreground"><tr><th className="py-1.5 font-medium">方面</th><th className="py-1.5 text-right font-medium">做得好（4–5 星）</th><th className="py-1.5 text-right font-medium">可改进（1–3 星）</th></tr></thead>
        <tbody className="divide-y divide-border">{data.tags.map((tag) => <tr key={tag.tag}><td className="py-1.5">{tagLabels[tag.tag] ?? tag.tag}</td>
          <td className="py-1.5 text-right tabular-nums">{tag.praiseCount}</td><td className="py-1.5 text-right tabular-nums">{tag.improveCount}</td></tr>)}</tbody>
      </table></div> : null}
      <details className="rounded-lg border border-border p-3">
        <summary className="min-h-8 cursor-pointer text-sm font-medium">全部评价（{data.ratings.length}）</summary>
        <ul className="mt-2 divide-y divide-border">{data.ratings.map((rating, index) => <li key={rating.memberId ?? index} className="space-y-1 py-2.5 text-sm">
          <p className="font-medium tabular-nums">{rating.stars} 星{rating.tags.length ? <span className="ml-2 text-xs font-normal text-muted-foreground">{rating.tags.map((tag) => tagLabels[tag] ?? tag).join("、")}</span> : null}</p>
          {rating.note ? <p className="whitespace-pre-wrap break-words leading-6">{rating.note}</p> : null}
          {rating.memberId ? <p className="text-xs text-muted-foreground">{rating.fullName} · {formatAdminDateTime(rating.updatedAt ?? null, "")}</p> : null}
        </li>)}</ul>
      </details>
    </>}
    {data.kind === "matching" ? <ActivityNotPlayedList roundId={roundId} rows={data.notPlayed} canManage={canManage} decideAction={decideAction} onSaved={onSaved} /> : null}
  </section>
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="rounded-xl border border-border bg-background p-4"><p className="text-xs text-muted-foreground">{label}</p>
    <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>{hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}</div>
}
