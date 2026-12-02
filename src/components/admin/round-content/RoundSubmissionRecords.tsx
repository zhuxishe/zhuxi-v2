"use client"

import { Download, Plus } from "lucide-react"
import { useState } from "react"
import Link from "next/link"
import type { RoundContentConfig, RoundPurpose } from "@/types"
import { Button } from "@/components/ui/button"
import { SubmissionTable } from "../SubmissionTable"
import { RoundAnswerList } from "./RoundAnswerList"
import { buildRoundSubmissionCsv, submissionIdentity } from "@/lib/matching/round-submission-export"
import type { AdminRegistrationAction } from "@/lib/matching/admin-registration-management"
import { RegistrationChangeDialog } from "./RegistrationChangeDialog"

interface Props {
  roundName: string; purpose: RoundPurpose; config: RoundContentConfig
  submissions: Record<string, any>[]; editable: boolean; showRaw: boolean
  onEdit: (submission: Record<string, any>) => void; onCreate: () => void
  counts?: { total: number; active: number }
  management?: { roundId: string; action: AdminRegistrationAction; blocked: string | null; matchingHref?: string; onRefresh: () => void }
  page?: number
}

export function RoundSubmissionRecords({ roundName, purpose, config, submissions, editable, showRaw, onEdit, onCreate, counts, management, page = 1 }: Props) {
  const [selected, setSelected] = useState<Record<string, any> | null>(null)
  const [notice, setNotice] = useState("")
  if (purpose === "announcement") return <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">本期仅发布活动通知，不收集报名或问卷。</p>
  const total = counts?.total ?? submissions.length
  const activeCount = counts?.active ?? submissions.filter((submission) => !submission.cancelled_at).length
  const cancelledCount = total - activeCount
  const pages = Math.ceil(total / 500)
  const renderAction = management ? (submission: Record<string, any>) => {
    const label = submission.cancelled_at ? "恢复报名" : "取消报名"
    return <Button type="button" size="sm" variant="outline" className="min-h-9" disabled={Boolean(management.blocked)}
      aria-label={`${label} · ${submissionIdentity(submission).name}`} onClick={() => { setNotice(""); setSelected(submission) }}>{label}</Button>
  } : undefined
  function download() {
    const url = URL.createObjectURL(new Blob([buildRoundSubmissionCsv(submissions, config, purpose)], { type: "text/csv;charset=utf-8" }))
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = `${roundName.replace(/[\\/:*?"<>|]/g, "-")}-提交记录${pages > 1 ? `-第${page}页` : ""}.csv`
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section id="round-submissions" className="relative z-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-sm font-semibold">{purpose === "registration" ? "报名名单" : "问卷提交"} · {`有效 ${activeCount} 人 · 已取消 ${cancelledCount} 人 · 共 ${total} 份`}</h3>
      <div className="flex gap-2">
        {showRaw && <Button size="sm" variant="outline" disabled={!submissions.length} onClick={download}><Download className="mr-1 size-4" />{pages > 1 ? "导出本页 CSV" : "导出 CSV"}</Button>}
        {purpose === "matching" && editable && !config.questions.some((question) => question.required) && <Button size="sm" variant="outline" onClick={onCreate}><Plus className="mr-1 size-4" />新增问卷</Button>}
      </div>
    </div>
    {pages > 1 && <nav aria-label="报名名单分页" className="flex gap-3 text-sm">
      {page > 1 && <Link className="text-primary underline" href={`?submissionsPage=${page - 1}#round-submissions`}>上一页</Link>}
      <span>第 {page} / {pages} 页 · 共 {total} 条</span>
      {page < pages && <Link className="text-primary underline" href={`?submissionsPage=${page + 1}#round-submissions`}>下一页</Link>}
    </nav>}
    {management?.blocked && <p className="rounded-lg bg-muted p-3 text-sm">{management.blocked}
      {management.matchingHref && <Link href={management.matchingHref} className="ml-2 font-medium text-primary underline">查看匹配方案与运行记录</Link>}</p>}
    {notice && <p role="status" className="text-sm font-medium text-primary">{notice}</p>}
    {purpose === "registration" && <p className="text-xs text-muted-foreground">保留全部报名历史；已取消记录不计入有效报名。导出文件包含报名状态及取消时间。</p>}
    {purpose === "matching" ? <SubmissionTable submissions={submissions} onEdit={onEdit} editable={editable} showRaw={showRaw} renderAction={renderAction} /> : <RoundAnswerList submissions={submissions} config={config} showRaw={showRaw} registration renderAction={renderAction} />}
    {purpose === "matching" && config.questions.length > 0 && <div className="space-y-3"><h4 className="text-sm font-semibold">补充问题回答</h4><RoundAnswerList submissions={submissions} config={config} showRaw={showRaw} /></div>}
    {selected && management && <RegistrationChangeDialog roundId={management.roundId} roundName={roundName} purpose={purpose} submission={selected}
      action={management.action} blocked={management.blocked} matchingHref={management.matchingHref} onClose={() => setSelected(null)} onRefresh={management.onRefresh}
      onSaved={(message) => { setSelected(null); setNotice(message); management.onRefresh() }} />}
  </section>
}
