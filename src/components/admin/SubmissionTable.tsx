"use client"

import { formatAdminDateTime } from "@/lib/admin-datetime"
import { calendarWeekday } from "@/lib/calendar-date"
import { useState } from "react"
import { ChevronDown, ChevronRight, Pencil } from "lucide-react"

 
type Sub = Record<string, any>

interface Props {
  submissions: Sub[]
  onEdit?: (sub: Sub) => void
  editable?: boolean
  showRaw?: boolean
  renderAction?: (sub: Sub) => React.ReactNode
}

const GAME_TYPE_COLORS: Record<string, string> = {
  "双人": "bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-400",
  "多人": "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  "都可以": "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400",
}

export function SubmissionTable({ submissions, onEdit, editable = true, showRaw = true, renderAction }: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null)

  if (submissions.length === 0) {
    return <p className="text-sm text-muted-foreground py-6 text-center">暂无问卷提交</p>
  }

  return (
    <div className="space-y-2">
      {submissions.map((sub) => {
        const m = Array.isArray(sub.member) ? sub.member[0] : sub.member
        const identity = m?.member_identity ?? {}
        const name = identity.full_name ?? identity.nickname ?? "未知"
        const school = identity.school_name ?? ""
        const avail = (sub.availability ?? {}) as Record<string, string[]>
        const slotCount = Object.values(avail).reduce((sum, s) => sum + s.length, 0)
        const dayCount = Object.keys(avail).length
        const expanded = expandedId === sub.id

        if (!showRaw) {
          return (
            <div
              key={sub.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-card px-4 py-3 ring-1 ring-foreground/10"
            >
              <div>
                <span className="text-sm font-medium">{name}</span>
                {school && <span className="ml-3 text-xs text-muted-foreground">{school}</span>}
              </div>
              <span className="text-xs text-muted-foreground">
                {sub.cancelled_at ? `已取消 · ${sub.cancelled_by_staff ? "工作人员代取消 · " : ""}${formatAdminDateTime(sub.cancelled_at)}（日本时间）` : "有效报名"} · 原始问卷仅超级管理员可查看
              </span>
              {renderAction?.(sub)}
            </div>
          )
        }

        return (
          <div key={sub.id} className="rounded-lg bg-card ring-1 ring-foreground/10">
            <div className="flex flex-wrap items-center gap-1 px-3 py-1">
              <button
                type="button"
                onClick={() => setExpandedId(expanded ? null : sub.id)}
                aria-expanded={expanded}
                aria-controls={`submission-${sub.id}`}
                className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 px-1 py-2 text-left"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{name}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${sub.cancelled_at ? "bg-muted" : "bg-primary/10 text-primary"}`}>{sub.cancelled_at ? "已取消" : "有效报名"}</span>
                  {school && <span className="text-xs text-muted-foreground">{school}</span>}
                  <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${GAME_TYPE_COLORS[sub.game_type_pref] ?? ""}`}>
                    {sub.game_type_pref}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    性别偏好: {sub.gender_pref}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-xs text-muted-foreground">{dayCount}天 {slotCount}时段</span>
                  {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                </span>
              </button>
              {editable && onEdit && !sub.cancelled_at && (
                <button
                  type="button"
                  onClick={() => onEdit(sub)}
                  className="rounded p-2 hover:bg-muted transition-colors"
                  title="编辑问卷"
                  aria-label="编辑问卷"
                >
                  <Pencil className="size-3.5 text-muted-foreground" />
                </button>
              )}
              {renderAction?.(sub)}
            </div>

            {expanded && (
              <div id={`submission-${sub.id}`} className="border-t border-border px-4 py-3 space-y-3">
                {/* 时段 Grid */}
                <div>
                  <p className="text-xs font-medium mb-2">可用时段</p>
                  <AvailabilityMiniGrid availability={avail} />
                </div>
                {/* 兴趣标签 + 社交风格 */}
                {(sub.interest_tags?.length > 0 || sub.social_style) && (
                  <div className="flex flex-wrap gap-3">
                    {sub.interest_tags?.length > 0 && (
                      <div>
                        <p className="text-xs font-medium mb-1">题材偏好</p>
                        <div className="flex flex-wrap gap-1">
                          {sub.interest_tags.map((t: string) => (
                            <span key={t} className="text-[10px] px-1.5 py-0.5 rounded bg-muted">{t}</span>
                          ))}
                        </div>
                      </div>
                    )}
                    {sub.social_style && (
                      <div>
                        <p className="text-xs font-medium mb-1">社交风格</p>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-sakura/10 text-sakura">{sub.social_style}</span>
                      </div>
                    )}
                  </div>
                )}
                {/* 留言 */}
                {sub.message && (
                  <div>
                    <p className="text-xs font-medium mb-1">给工作人员的话</p>
                    <p className="text-xs text-muted-foreground">{sub.message}</p>
                  </div>
                )}
                <p className="text-[10px] text-muted-foreground">
                  提交时间: {formatAdminDateTime(sub.created_at)}
                  {sub.cancelled_at && ` · ${sub.cancelled_by_staff ? "工作人员代取消 · " : ""}取消时间: ${formatAdminDateTime(sub.cancelled_at)}（日本时间）`}
                </p>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** 简洁的可用时段展示 */
function AvailabilityMiniGrid({ availability }: { availability: Record<string, string[]> }) {
  const dates = Object.keys(availability).sort()
  const slots = ["上午", "下午", "晚上"]

  if (dates.length === 0) {
    return <p className="text-xs text-muted-foreground">未选择时段</p>
  }

  return (
    <div className="overflow-x-auto">
      <table className="text-[10px]">
        <thead>
          <tr>
            <th className="pr-2 text-left font-medium text-muted-foreground">日期</th>
            {slots.map((s) => (
              <th key={s} className="px-2 text-center font-medium text-muted-foreground">{s}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dates.map((date) => {
            const dayOfWeek = calendarWeekday(date)
            const weekday = ["日", "月", "火", "水", "木", "金", "土"][dayOfWeek]
            const isWeekend = dayOfWeek === 0 || dayOfWeek === 6
            return (
              <tr key={date} className={isWeekend ? "bg-primary/5" : ""}>
                <td className="pr-2 py-0.5 whitespace-nowrap">
                  {date.slice(5)} ({weekday})
                </td>
                {slots.map((slot) => (
                  <td key={slot} className="px-2 py-0.5 text-center">
                    {availability[date]?.includes(slot)
                      ? <span className="inline-block size-3 rounded-sm bg-primary" />
                      : <span className="inline-block size-3 rounded-sm bg-muted" />
                    }
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
