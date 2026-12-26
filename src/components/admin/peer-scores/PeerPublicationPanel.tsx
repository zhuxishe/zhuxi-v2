import { formatAdminDateTime } from "@/lib/admin-datetime"
import { MODE_LABELS, publicationLabel } from "@/lib/member-master/peer-publication"
import type { AdminPeerPublication, PeerPublicationMode } from "@/types/admin-peer-publication"
import { PeerPublicationEditor } from "./PeerPublicationEditor"

function historyValue(mode: PeerPublicationMode, score: number | null) {
  return MODE_LABELS[mode] + (score === null ? "" : ` ${score.toFixed(1)} 分`)
}

export function PeerPublicationPanel({ publication }: { publication: AdminPeerPublication | null }) {
  if (!publication) return <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">暂时无法确认玩家端展示状态。请刷新页面后再调整合拍分。</p>
  const { manual_score, auto_score, mode, published_at, history } = publication
  const editable = publication.state === "published" || mode !== "auto"
  return <section aria-labelledby="publication-title" className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="publication-title" className="font-semibold">合拍分发布管理</h3>
      <span className="text-xs text-muted-foreground">每天 03:00 更新（日本时间）</span>
    </div>
    <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div className="rounded-lg bg-primary/5 p-3 text-primary">
        <dt className="text-xs">玩家端当前显示</dt>
        <dd className="mt-1.5 text-lg font-semibold tabular-nums">{publicationLabel(publication)}</dd>
      </div>
      {[
        ["发布方式", MODE_LABELS[mode]],
        ["最近一期自动分", auto_score === null ? "暂无" : `${auto_score.toFixed(1)} 分`],
        ["手动指定分数", manual_score === null ? "未指定" : `${manual_score.toFixed(1)} 分`],
      ].map(([label, value]) => <div key={label} className="rounded-lg bg-muted/30 p-3">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-1.5 text-lg font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <p className="mt-3 text-xs leading-5 text-muted-foreground">
      {published_at && <>自动分最近更新于 {formatAdminDateTime(published_at)}（日本时间）。</>}
      首页、个人主页和社区主页同步展示。{!editable && "首次自动发布后才能手动调整或暂停公开。"}
    </p>
    {editable && <PeerPublicationEditor key={publication.member_id} publication={publication} />}
    <details className="mt-4 border-t border-border pt-2">
      <summary className="cursor-pointer py-2 text-sm font-medium">调整记录{history?.length ? `（${history.length}）` : ""}</summary>
      {history?.length ? <ol className="divide-y divide-border">{history.map((item, index) =>
        <li key={`${item.created_at}-${index}`} className="space-y-1 break-words py-3 text-sm">
          <p className="font-medium">{historyValue(item.before_mode, item.before_score)} → {historyValue(item.after_mode, item.after_score)}</p>
          <p className="text-xs text-muted-foreground">{item.actor} · {formatAdminDateTime(item.created_at)}（日本时间）</p>
          <p className="whitespace-pre-wrap"><span className="mr-2 text-muted-foreground">操作原因</span>{item.reason}</p>
          {item.note && <p className="whitespace-pre-wrap"><span className="mr-2 text-muted-foreground">内部备注</span>{item.note}</p>}
        </li>)}</ol> : <p className="py-2 text-sm text-muted-foreground">暂无调整记录</p>}
    </details>
  </section>
}
