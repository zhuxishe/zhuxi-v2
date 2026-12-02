"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { createRound } from "@/app/admin/matching/rounds/new/actions"
import { Button } from "@/components/ui/button"
import type { RoundPurpose } from "@/types"
import { addCalendarDays } from "@/lib/calendar-date"
import { RoundCapacityFields } from "./round-content/RoundCapacityFields"
import { INVALID_CAPACITY, validRoundCapacity } from "@/lib/matching/admin-registration-capacity"

export function RoundCreateForm() {
  const router = useRouter()
  const [name, setName] = useState("")
  const [purpose, setPurpose] = useState<RoundPurpose>("matching")
  const [surveyStart, setSurveyStart] = useState("")
  const [surveyEnd, setSurveyEnd] = useState("")
  const [capacity, setCapacity] = useState<string | null>(null)
  const [actStart, setActStart] = useState("")
  const [actEnd, setActEnd] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** 设置活动开始日期时自动填充结束日期（+13天=14天范围） */
  function handleActStartChange(v: string) {
    setActStart(v)
    if (v) {
      setActEnd(addCalendarDays(v, purpose === "matching" ? 13 : 0))
    }
  }

  async function handleSubmit() {
    const limit = purpose === "announcement" || capacity === null ? null : Number(capacity)
    if (!validRoundCapacity(limit)) { setError(INVALID_CAPACITY); return }
    setSubmitting(true)
    setError(null)
    try {
      const res = await createRound({
        roundName: name, purpose, surveyStart, surveyEnd,
        activityStart: actStart, activityEnd: actEnd, capacity: limit,
      })
      if (res.error) { setError(res.error); return }
      router.replace(`/admin/matching/rounds/${res.roundId}${"contentSupported" in res && res.contentSupported === false ? "" : "/edit"}`)
    } catch {
      setError("暂时无法确认创建结果，请先返回匹配管理核对。")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="max-w-lg space-y-5">
      <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10 space-y-4">
        <h3 className="text-sm font-semibold">轮次信息</h3>
        <label className="block text-sm font-medium">用途
          <select value={purpose} onChange={(event) => setPurpose(event.target.value as RoundPurpose)} className="mt-1 w-full rounded-lg border bg-background px-3 py-2">
            <option value="matching">收集时间后匹配</option>
            <option value="registration">固定时间活动报名</option>
            <option value="announcement">仅发布活动通知</option>
          </select>
        </label>
        <div>
          <label className="text-sm font-medium mb-1 block">轮次名称</label>
          <input
            value={name} onChange={(e) => setName(e.target.value)}
            placeholder="例：第3期 双周活动"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          />
        </div>
      </div>

      <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10 space-y-4">
        <h3 className="text-sm font-semibold">{purpose === "announcement" ? "展示" : "收集"}时间（日本时间）</h3>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-sm font-medium mb-1 block">开放时间</label>
            <input type="datetime-local" value={surveyStart}
              onChange={(e) => setSurveyStart(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-sm font-medium mb-1 block">截止时间</label>
            <input type="datetime-local" value={surveyEnd}
              onChange={(e) => setSurveyEnd(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </div>
        </div>
        {purpose !== "announcement" && <RoundCapacityFields value={capacity} onChange={setCapacity} />}
      </div>

      <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10 space-y-4">
        <h3 className="text-sm font-semibold">活动日期范围</h3>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-sm font-medium mb-1 block">开始日期</label>
            <input type="date" value={actStart}
              onChange={(e) => handleActStartChange(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-sm font-medium mb-1 block">结束日期</label>
            <input type="date" value={actEnd}
              onChange={(e) => setActEnd(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {purpose === "matching" ? "选择开始日期后自动填充14天，可修改结束日期调整天数" : "支持单日活动。创建草稿后继续设置活动的具体时间、地点和展示内容。"}
        </p>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-3">
        <Button onClick={handleSubmit} disabled={submitting}>
          {submitting ? "创建中..." : "创建草稿并编辑内容"}
        </Button>
        <Button variant="outline" onClick={() => router.replace("/admin/matching")}>取消</Button>
      </div>
    </div>
  )
}
