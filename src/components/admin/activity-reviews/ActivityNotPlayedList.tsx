"use client"

import Link from "next/link"
import { useRef, useState } from "react"
import type { AdminNotPlayedRow, DecideNotPlayedAction, NotPlayedDecision, NotPlayedStatus } from "@/lib/activity-satisfaction/types"
import { activitySatisfactionCopy } from "@/lib/activity-satisfaction/copy"
import { adminAuditReasonIsValid } from "@/lib/member-master/audit-reason"
import { formatAdminDateTime } from "@/lib/admin-datetime"
import { AuditReasonField, MutationFeedback, primaryButtonClass, secondaryButtonClass, useAdminReviewMutation } from "./shared"

const STATUS: Record<NotPlayedStatus, string> = {
  pending: "待确认：评分要求仍保留", auto_exempt: "全组一致，已自动免除", reviewed: "已自行评价搭档，无需确认",
  exempt: "工作人员已确认免除", rejected: "工作人员未予免除",
}

/** "We never met" declarations. Staff confirm one-sided ones; nothing here penalises anyone. */
const rowKey = (row: AdminNotPlayedRow) => `${row.roundId ?? ""}:${row.memberId}`

/** Rows read for one activity need `roundId`; rows read across activities carry their own. */
export function ActivityNotPlayedList({ roundId, rows, canManage, decideAction, onSaved, embedded = true, emptyText = "本场还没有未成行申报。" }: {
  roundId?: string; rows: AdminNotPlayedRow[]; canManage: boolean; decideAction?: DecideNotPlayedAction; onSaved?: () => void
  embedded?: boolean; emptyText?: string
}) {
  const [selected, setSelected] = useState<{ key: string; decision: NotPlayedDecision } | null>(null)
  const reasons = activitySatisfactionCopy("zh").reasons
  const target = rows.find((row) => rowKey(row) === selected?.key)
  const targetRound = target?.roundId ?? roundId
  return <div className={embedded ? "space-y-3 border-t border-border pt-4" : "space-y-3"}>
    {embedded ? <h3 className="text-sm font-semibold">未成行申报</h3> : null}
    <p className="text-xs leading-5 text-muted-foreground">同组成员都申报未成行时，自动免除本场评分要求。只有部分成员申报时，请联系该组核实后在这里确认。这里的操作只影响评分要求，不会扣分或处罚。</p>
    {rows.length === 0 ? <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">{emptyText}</p> : <ul className="divide-y divide-border">
      {rows.map((row) => {
        const label = reasons[row.group.length > 1 ? "group" : "pair"][row.reason]
        return <li key={rowKey(row)} className="space-y-1.5 py-3 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              {row.roundId ? <p className="text-xs font-medium text-primary"><Link href={`/admin/activity-reviews?roundId=${encodeURIComponent(row.roundId)}`} className="hover:underline">{row.roundName || "未命名活动"}</Link>{row.isTest ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-normal text-muted-foreground">测试</span> : null}</p> : null}
              <p className="break-words font-medium">{row.fullName}{row.nickname ? <span className="ml-2 font-normal text-muted-foreground">（{row.nickname}）</span> : null}</p>
              <p>{label.label}{label.hint ? ` · ${label.hint}` : ""}{row.named.length ? `：${row.named.join("、")}` : ""}</p>
              {row.note ? <p className="whitespace-pre-wrap break-words leading-6 text-muted-foreground">{row.note}</p> : null}
              <p className="text-xs text-muted-foreground">同组：{row.group.map((member) => `${member.fullName}${member.declared ? "（已申报）" : "（未申报）"}`).join("、") || "无"}</p>
              <p className="text-xs text-muted-foreground">{STATUS[row.status]} · 申报于 {formatAdminDateTime(row.updatedAt, "")}</p>
              {row.decisionReason ? <p className="text-xs text-muted-foreground">{row.decidedByName ?? "工作人员"}：{row.decisionReason}</p> : null}
            </div>
            {canManage && decideAction ? <div className="flex shrink-0 gap-2">
              {row.status !== "exempt" ? <button type="button" disabled={Boolean(selected)} className={secondaryButtonClass} aria-label={`确认免除 ${row.fullName}`} onClick={() => setSelected({ key: rowKey(row), decision: "exempt" })}>确认免除</button> : null}
              {row.status !== "rejected" ? <button type="button" disabled={Boolean(selected)} className={secondaryButtonClass} aria-label={`不予免除 ${row.fullName}`} onClick={() => setSelected({ key: rowKey(row), decision: "rejected" })}>不予免除</button> : null}
            </div> : null}
          </div>
        </li>
      })}
    </ul>}
    {selected && target && targetRound && decideAction ? <NotPlayedDecisionForm key={`${selected.key}:${selected.decision}:${target.version}`} roundId={targetRound} row={target} decision={selected.decision}
      decideAction={decideAction} onCancel={() => setSelected(null)} onSaved={() => { setSelected(null); onSaved?.() }} /> : null}
  </div>
}

function NotPlayedDecisionForm({ roundId, row, decision, decideAction, onSaved, onCancel }: {
  roundId: string; row: AdminNotPlayedRow; decision: NotPlayedDecision; decideAction: DecideNotPlayedAction; onSaved: () => void; onCancel: () => void
}) {
  const [reason, setReason] = useState("")
  const mutation = useAdminReviewMutation()
  const inFlight = useRef(false)
  const disabled = mutation.pending || mutation.success
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (inFlight.current || disabled || !adminAuditReasonIsValid(reason)) return
    inFlight.current = true
    try {
      if (await mutation.run(() => decideAction({ roundId, memberId: row.memberId, decision, expectedVersion: row.version, reason: reason.trim() }))) onSaved()
    } finally { inFlight.current = false }
  }
  return <form onSubmit={submit} className="space-y-4 rounded-lg border border-primary/30 bg-primary/5 p-4">
    <p className="text-sm font-medium">{decision === "exempt" ? "确认未成行并免除本场评分要求" : "不予免除，保留本场评分要求"}：{row.fullName}{row.roundName ? `（${row.roundName}）` : ""}</p>
    <p className="text-xs leading-5 text-muted-foreground">{decision === "exempt" ? "适用于已联系该组并核实确实没有见面的情况。确认后玩家不能再修改这条申报。" : "适用于核实后确认该组已经完成活动的情况。玩家仍需评价一位搭档后才能报名下一场。"}</p>
    <AuditReasonField id={`not-played-reason-${row.memberId}`} value={reason} onChange={setReason} disabled={disabled} />
    <div className="flex flex-wrap gap-3">
      <button type="submit" disabled={disabled || !adminAuditReasonIsValid(reason)} className={primaryButtonClass}>{mutation.pending ? "保存中…" : "确认"}</button>
      <button type="button" disabled={disabled} onClick={() => { if (!disabled && !inFlight.current) onCancel() }} className={secondaryButtonClass}>取消</button>
    </div>
    <MutationFeedback error={mutation.error} success={mutation.success} />
  </form>
}
