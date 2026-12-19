"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { updateMemberStatus } from "@/app/admin/members/[id]/interview/actions"
import { adminAuditReasonIsValid } from "@/lib/member-master/audit-reason"
import type { DecisionConflict } from "@/lib/queries/member-approval-conflict"
import { Button } from "@/components/ui/button"
import { Check, RotateCcw, X } from "lucide-react"

interface Props {
  memberId: string
  memberName: string
  currentStatus: string
  updatedAt: string
  ignoredAt?: string | null
  accountStatus: string | null
  approvalBlockReason?: string | null
}

const ACTIONS = [
  { status: "pending", label: "恢复待审核", icon: RotateCcw, variant: "outline" as const },
  { status: "approved", label: "通过", icon: Check, variant: "default" as const },
  { status: "rejected", label: "拒绝", icon: X, variant: "outline" as const },
  { status: "inactive", label: "标记非活动", icon: X, variant: "outline" as const },
] as const

export function MemberStatusActions({ memberId, memberName, currentStatus, updatedAt, ignoredAt, accountStatus, approvalBlockReason }: Props) {
  const router = useRouter()
  const [loading, setLoading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<DecisionConflict | null>(null)
  const [reason, setReason] = useState("")
  const unavailable = accountStatus !== "active" ? "当前账号非正常状态，暂不可审批。"
    : !updatedAt || ignoredAt === undefined ? "未能核对审批版本或忽略状态，请刷新后再操作。" : null

  async function handleAction(status: string, label: string) {
    if (unavailable || ignoredAt === undefined || loading || conflict) return
    const warning = ignoredAt ? "本次操作也会结束原忽略标记。" : ""
    if (!confirm(`确认将「${memberName}」（档案尾号 ${memberId.slice(-6)}）的审批状态改为「${label}」吗？${warning}`)) return
    setLoading(status)
    setError(null)
    try {
      const result = await updateMemberStatus(memberId, status, reason, { status: currentStatus, updatedAt, ignoredAt })
      if (result.error) {
        setError(result.error)
        if (result.conflict) setConflict(result.conflict)
        return
      }
      setReason("")
      router.refresh()
    } catch {
      setError("未确认操作结果，请先刷新核对。")
    } finally {
      setLoading(null)
    }
  }

  const available = ACTIONS.filter(a => a.status !== currentStatus && !(a.status === "approved" && approvalBlockReason))

  return (
    <section className="scroll-mt-20 rounded-xl border border-border bg-card p-4" aria-labelledby="approval-actions-title">
      <h2 id="approval-actions-title" className="scroll-mt-20 font-semibold">审批状态</h2>
      <p className="mt-1 text-xs text-muted-foreground">在这里更正审批状态会保留面试日期和负责人。暂停登录请使用账号生命周期面板。</p>
      {ignoredAt ? <p className="mt-2 text-sm text-amber-800">此次审批将同时结束原忽略标记，保留历史记录。</p> : null}
      {unavailable || approvalBlockReason ? <p role="status" className="mt-2 text-sm text-amber-800">{unavailable || approvalBlockReason}</p> : null}
      {!unavailable && !conflict ? <div className="mt-3 flex flex-col gap-2 lg:flex-row lg:items-end">
        <label className="min-w-0 flex-1">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">状态变更原因（内部记录，必填 4–500 字）</span>
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={1000}
            placeholder="例如，面试复核通过"
            className="min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
            disabled={loading !== null}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {available.map(({ status, label, icon: Icon, variant }) => (
            <Button key={status} size="sm" variant={variant} onClick={() => handleAction(status, label)} disabled={loading !== null || !adminAuditReasonIsValid(reason)}>
              <Icon className="size-4" />
              {loading === status ? "处理中..." : label}
            </Button>
          ))}
        </div>
      </div> : null}
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      {conflict && <div className="mt-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        {conflict.status && <p className="font-semibold">当前状态　{conflict.status}</p>}
        {conflict.details && <>
          <p>操作人员　{conflict.details.actor} · {conflict.details.time}（日本时间）</p>
          <p className="whitespace-pre-wrap break-words">内部原因　{conflict.details.reason}</p>
        </>}
        <Button type="button" size="sm" variant="outline" onClick={() => window.location.reload()}>查看最新资料</Button>
      </div>}
    </section>
  )
}
