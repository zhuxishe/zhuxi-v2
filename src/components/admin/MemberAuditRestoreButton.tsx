"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { RotateCcw } from "lucide-react"
import { useRouter } from "next/navigation"
import { previewMemberAuditAction, restoreMemberAuditAction } from "@/app/admin/members/[id]/restore-actions"
import { adminAuditReasonIsValid } from "@/lib/member-master/audit-reason"
import type { RestorePreview } from "@/lib/queries/member-approval"
import { Button } from "@/components/ui/button"
import { formatMemberValue, memberAuditSectionLabel, memberFieldLabel } from "./member-center-utils"

export function MemberAuditRestoreButton({ memberId, eventId }: { memberId: string; eventId: number | string }) {
  const router = useRouter()
  const [reason, setReason] = useState("")
  const [preview, setPreview] = useState<RestorePreview | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function loadPreview() {
    setError(null)
    setConfirmed(false)
    startTransition(async () => {
      try {
        const result = await previewMemberAuditAction({ memberId, eventId })
        if (!result.success) { setError(result.error); return }
        if (!result.preview.changes.length) { setError("当前值与该事件修改前相同，无需恢复。"); return }
        setPreview(result.preview)
      } catch {
        setError("未能加载最新数据，请重新预览。")
      }
    })
  }

  function restore() {
    if (!preview || !confirmed || !adminAuditReasonIsValid(reason) || pending) return
    if (!window.confirm(`确认将「${memberAuditSectionLabel(preview.section)}」整个分区恢复至事件 #${eventId} 修改前吗？这将覆盖上方列出的 ${preview.changes.length} 项差异，并新增一条审计记录。`)) return
    setError(null)
    startTransition(async () => {
      try {
        const result = await restoreMemberAuditAction({ memberId, eventId, reason, updatedAt: preview.updatedAt, token: preview.token, confirmed })
        if (!result.success) { setError(result.error); return }
        setReason("")
        router.refresh()
      } catch {
        setError("未确认操作结果，请先刷新核对。")
      } finally {
        setConfirmed(false)
        setPreview(null)
      }
    })
  }

  if (!preview) return (
    <div className="space-y-1">
      <Button type="button" size="sm" variant="outline" onClick={loadPreview} disabled={pending}>
        <RotateCcw className="size-4" aria-hidden="true" />
        {pending ? "正在核对…" : "预览分区恢复"}
      </Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )

  return (
    <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="font-semibold">恢复整个「{memberAuditSectionLabel(preview.section)}」分区</p>
      {preview.section === "application" && <p>
        仅需更正审批状态时，请前往
        <Link className="font-medium underline" href={`/admin/members/${memberId}#approval-actions-title`}>概览中的审批状态</Link>，保留面试和其他资料。
      </p>}
      <p>以下当前值会被替换为该事件修改前的值，包括此后才修改的字段。</p>
      {preview.endsIgnore && <p className="font-semibold">同时结束原忽略标记，保留忽略历史。</p>}
      <dl className="max-h-64 space-y-2 overflow-y-auto rounded bg-white p-2 text-xs">
        {preview.changes.map(({ field, current, target }) => {
          const key = field === "status" && preview.section === "application" ? "member_status" : field
          return (
            <div key={field} className="break-all">
              <dt className="font-semibold">{memberFieldLabel(key)}</dt>
              <dd className="whitespace-pre-wrap">当前值　{formatMemberValue(current, key)}</dd>
              <dd className="whitespace-pre-wrap">恢复为　{formatMemberValue(target, key)}</dd>
            </div>
          )
        })}
      </dl>
      <label className="block text-xs font-medium">
        恢复原因（必填 4–500 字）
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} rows={2}
          placeholder="说明为什么要恢复该历史值"
          className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm outline-none focus:border-primary" disabled={pending} />
      </label>
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={pending} />
        我已核对全部差异，确认恢复整个分区。
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="destructive" onClick={restore} disabled={pending || !confirmed || !adminAuditReasonIsValid(reason)}>
          {pending ? "恢复中…" : "确认恢复分区"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => { setPreview(null); setReason(""); setConfirmed(false) }} disabled={pending}>取消</Button>
      </div>
    </div>
  )
}
