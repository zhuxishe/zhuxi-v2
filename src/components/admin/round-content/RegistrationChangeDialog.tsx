"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { adminAuditReasonIsValid } from "@/lib/member-master/audit-reason"
import { submissionIdentity } from "@/lib/matching/round-submission-export"
import type { AdminRegistrationAction } from "@/lib/matching/admin-registration-management"
import type { RoundPurpose } from "@/types"

interface Props {
  roundId: string
  roundName: string
  purpose: RoundPurpose
  submission: Record<string, any>
  action: AdminRegistrationAction
  blocked?: string | null
  matchingHref?: string
  onClose: () => void
  onRefresh: () => void
  onSaved: (message: string) => void
}

export function RegistrationChangeDialog({ roundId, roundName, purpose, submission, action, blocked, matchingHref, onClose, onRefresh, onSaved }: Props) {
  const [reason, setReason] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [frozen, setFrozen] = useState(false)
  const busy = useRef(false)
  const restore = Boolean(submission.cancelled_at)
  const verb = restore ? "恢复报名" : "取消报名"
  const { name, school } = submissionIdentity(submission)
  const member = Array.isArray(submission.member) ? submission.member[0] : submission.member
  const memberLabel = member?.member_number ? `成员编号 ${member.member_number}` : `成员 ID ${submission.member_id}`
  const description = restore
    ? "恢复后，该玩家将重新计入本轮有效报名。系统会检查剩余名额和参与资格。"
    : purpose === "matching"
      ? "取消后保留原问卷，该玩家退出本轮匹配候选名单。设有人数上限时将释放 1 个名额。"
      : "取消后保留原报名记录和回答。设有人数上限时将释放 1 个名额。"

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy.current || frozen || blocked || !adminAuditReasonIsValid(reason)) return
    busy.current = true
    setPending(true)
    setError("")
    try {
      const result = await action({ roundId, submissionId: submission.id, expectedUpdatedAt: submission.updated_at,
        operation: restore ? "restore" : "cancel", reason: reason.trim() })
      if ("error" in result) {
        setError(result.error)
        setFrozen(Boolean(result.frozen))
        onRefresh()
      } else {
        onSaved(`已为「${name}」${verb}。`)
      }
    } catch {
      setError("网络响应中断，请刷新名单核对实际状态后重试。")
      onRefresh()
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy.current) onClose() }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!pending}>
      <DialogHeader>
        <DialogTitle>为玩家{verb}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 rounded-lg bg-muted/55 p-3 text-sm">
        <dt className="text-muted-foreground">活动</dt><dd className="break-words font-medium">{roundName}</dd>
        <dt className="text-muted-foreground">玩家</dt><dd className="min-w-0"><strong>{name}</strong>{school && <span className="ml-2">{school}</span>}<span className="block break-all text-xs text-muted-foreground">{memberLabel}</span></dd>
      </dl>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="registration-change-reason" className="font-medium">操作理由</label>
          <textarea id="registration-change-reason" aria-describedby="registration-reason-hint" className="block min-h-20 w-full rounded-lg border bg-background p-2"
            rows={2} value={reason} disabled={pending} onChange={(event) => setReason(event.target.value)} />
          <p id="registration-reason-hint" className="text-xs text-muted-foreground">必填，4–500 字。仅供后台审计。</p>
        </div>
        {(blocked || error) && <p role="alert" className="text-sm text-destructive">{blocked || error}</p>}
        {(frozen || blocked) && purpose === "matching" && <Link href={matchingHref || "/admin/matching"} onClick={onClose} className="text-sm font-medium text-primary underline">查看匹配方案与运行记录</Link>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>返回名单</Button>
          <Button type="submit" variant={restore ? "default" : "destructive"} disabled={pending || frozen || Boolean(blocked) || !adminAuditReasonIsValid(reason)}>
            {pending ? "处理中…" : `确认${verb}`}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
