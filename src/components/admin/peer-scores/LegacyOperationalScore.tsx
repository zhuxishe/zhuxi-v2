import { formatAdminDateTime } from "@/lib/admin-datetime"
import type { MemberPeerScoreDetail } from "@/types/member-peer-score-detail"

export function LegacyOperationalScore({ operationalScore }: Pick<MemberPeerScoreDetail, "operationalScore">) {
  return <details className="rounded-xl border border-border bg-card px-4 py-3 sm:px-5">
    <summary className="cursor-pointer py-1 text-sm font-medium">历史运营分与备注（不参与当前展示）</summary>
    {operationalScore ? <>
      <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Metric label="后台保存的运营分" value={operationalScore.score === null ? "未记录" : `${operationalScore.score.toFixed(1)} / 5`} />
        <Metric label="历史展示状态" value={operationalScore.status === "published" ? "已发布" : "待评估"} />
        <Metric label="分数来源" value={operationalScore.source === "manual" ? "人工维护" : "初始分"} />
      </dl>
      <div className="mt-4 border-t border-border pt-4">
        <h4 className="text-sm font-medium">运营备注</h4>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6">{operationalScore.internalNote?.trim() || "暂无运营备注"}</p>
      </div>
      <dl className="mt-3 grid gap-2 text-xs leading-5 text-muted-foreground sm:grid-cols-2">
        <div><dt className="inline">指标发布人：</dt><dd className="inline">{operationalScore.publishedByName || "未记录"}</dd></div>
        <div><dt className="inline">指标最近修改人：</dt><dd className="inline">{operationalScore.updatedByName || "未记录"}</dd></div>
        <div><dt className="inline">指标发布时间：</dt><dd className="inline">{formatAdminDateTime(operationalScore.publishedAt, "未发布")}</dd></div>
        <div><dt className="inline">指标更新时间：</dt><dd className="inline">{formatAdminDateTime(operationalScore.updatedAt, "未记录")}</dd></div>
      </dl>
    </> : <p role="status" className="mt-3 text-sm text-muted-foreground">尚无运营分记录。</p>}
  </details>
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-muted/30 p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-medium">{value}</dd></div>
}
