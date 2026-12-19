"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { InterviewEvalFormData, InterviewEvaluationRow, RiskLevel } from "@/types"
import { EVAL_DIMENSIONS, RISK_LEVEL_OPTIONS } from "@/lib/constants/interview"
import { adminAuditReasonIsValid } from "@/lib/member-master/audit-reason"
import { submitInterviewEval } from "@/app/admin/members/[id]/interview/actions"
import { Button } from "@/components/ui/button"
import { ScoreSlider } from "./ScoreSlider"
import { MemberCompositeScoreEditor } from "./MemberCompositeScoreEditor"
import type { MemberCompositeScores } from "@/types/member-composite-scores"

interface Props {
  memberId: string
  memberName: string
  adminName: string
  initialInterviewDate: string | null
  interviewer: string | null
  initialUpdatedAt: string
  existing?: InterviewEvaluationRow
  compositeScores: MemberCompositeScores | null
}

function buildInitial(existing?: InterviewEvaluationRow): InterviewEvalFormData {
  const defaults: InterviewEvalFormData = {
    communication: 3, articulation: 3, enthusiasm: 3, sincerity: 3,
    social_comfort: 3, humor: 3, emotional_stability: 3, boundary_respect: 3,
    team_orientation: 3, interest_alignment: 3, japanese_ability: 3,
    time_commitment: 3, leadership_potential: 3, openness: 3,
    responsibility: 3, first_impression: 3, overall_recommendation: 3,
    risk_level: "low", risk_notes: "", interviewer_notes: "",
  }
  if (!existing) return defaults
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [
    key, existing[key as keyof InterviewEvaluationRow] ?? fallback,
  ])) as unknown as InterviewEvalFormData
}

export function InterviewEvalForm({
  memberId, memberName, adminName, existing, compositeScores,
  initialInterviewDate, interviewer, initialUpdatedAt,
}: Props) {
  const router = useRouter()
  const [data, setData] = useState(() => buildInitial(existing))
  const [interviewDate, setInterviewDate] = useState(initialInterviewDate ?? "")
  // Preserve the version associated with the editable draft across unrelated
  // router refreshes (for example, a separate shared-score save).
  const [baseline, setBaseline] = useState({ date: initialInterviewDate ?? "", updatedAt: initialUpdatedAt })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reason, setReason] = useState("")
  const [saved, setSaved] = useState(false)

  function setField<K extends keyof InterviewEvalFormData>(key: K, val: InterviewEvalFormData[K]) {
    setData((prev) => ({ ...prev, [key]: val }))
    setSaved(false)
  }

  async function handleSubmit() {
    if (!adminAuditReasonIsValid(reason)) {
      setError("请填写 4–500 个字符的保存原因")
      return
    }
    const dateChange = interviewDate === baseline.date ? undefined : (interviewDate || null)
    if (dateChange === null && !window.confirm("确认清空成员主档中的面试日期？")) return
    setSubmitting(true)
    setError(null)
    setSaved(false)
    try {
      const result = await submitInterviewEval(memberId, data, dateChange, reason, baseline.updatedAt)
      if (!result.success) setError(result.error)
      else {
        setBaseline({ date: interviewDate, updatedAt: result.updatedAt })
        setReason("")
        setSaved(true)
        router.refresh()
      }
    } catch {
      setError("保存未完成，请重试。当前填写内容已保留。")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <fieldset disabled={submitting} aria-label="面试评分与备注" className="min-w-0 space-y-6">
      <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10 space-y-3">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-xs text-muted-foreground">评估对象</label>
            <p className="text-sm font-medium mt-1">{memberName}</p>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">本次评估人</label>
            <p className="text-sm font-medium mt-1">{adminName}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">面试负责人</p>
            <p className="text-sm font-medium mt-1">{interviewer || "未指定"}</p>
          </div>
          <div>
            <label htmlFor="actual-interview-date" className="text-xs text-muted-foreground">实际面试日期</label>
            <input id="actual-interview-date" type="date" value={interviewDate}
              onChange={(e) => { setInterviewDate(e.target.value); setSaved(false) }}
              className="w-full mt-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary" />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">仅修改日期时才会同步到成员主档。保存评估不会更换面试负责人。</p>
      </div>

      <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10 space-y-4">
        <h3 className="text-sm font-semibold">17 维度评分 (1-5)</h3>
        {EVAL_DIMENSIONS.map((dim) => (
          <ScoreSlider
            key={dim.key}
            label={dim.label}
            description={dim.description}
            value={data[dim.key as keyof InterviewEvalFormData] as number}
            onChange={(v) => setField(dim.key as keyof InterviewEvalFormData, v)}
          />
        ))}
      </div>

      {compositeScores ? <MemberCompositeScoreEditor initial={compositeScores} /> : null}

      <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10 space-y-4">
        <h3 className="text-sm font-semibold">风险评估</h3>
        <div className="flex gap-2">
          {RISK_LEVEL_OPTIONS.map((opt) => (
            <button key={opt.value} type="button" onClick={() => setField("risk_level", opt.value as RiskLevel)}
              className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${data.risk_level === opt.value ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
            >{opt.label}</button>
          ))}
        </div>
        <textarea className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary" rows={2} placeholder="风险备注（可选）" value={data.risk_notes} onChange={(e) => setField("risk_notes", e.target.value)} />
      </div>

      <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10">
        <h3 className="text-sm font-semibold mb-3">面试官备注</h3>
        <textarea className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary" rows={3} placeholder="其他观察和备注..." value={data.interviewer_notes} onChange={(e) => setField("interviewer_notes", e.target.value)} />
      </div>

      <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10">
        <label className="block">
          <span className="text-sm font-semibold">面试评估保存原因（必填）</span>
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            rows={3}
            placeholder="例如：2026-08-30 面试完成，录入本人评估"
            className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            disabled={submitting}
          />
        </label>
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {saved && <p role="status" className="text-sm text-primary">评估已保存，可以继续填写。</p>}
      {compositeScores ? <p className="text-xs text-muted-foreground">综合评分请使用上方的“保存综合评分”单独保存。</p> : null}
      <div className="flex gap-3">
        <Button onClick={handleSubmit} disabled={submitting || !adminAuditReasonIsValid(reason)}>{submitting ? "保存中..." : "保存评估"}</Button>
        <Button variant="outline" onClick={() => router.back()}>取消</Button>
      </div>
    </fieldset>
  )
}
