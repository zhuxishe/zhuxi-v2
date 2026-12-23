"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import type { AdminNotPlayedQueue, AdminSatisfactionResult, DecideNotPlayedAction, NotPlayedQueueFilter } from "@/lib/activity-satisfaction/types"
import { ActivityNotPlayedList } from "./ActivityNotPlayedList"

const href = (filter: NotPlayedQueueFilter, page = 1) => `/admin/activity-reviews/not-played?${new URLSearchParams({ ...(filter === "all" ? { status: "all" } : {}), ...(page > 1 ? { page: String(page) } : {}) })}`.replace(/\?$/, "")
const tab = (active: boolean) => `inline-flex min-h-10 items-center rounded-lg px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary ${active ? "bg-primary text-primary-foreground" : "border border-border bg-card hover:bg-muted"}`

/** Every activity's not-played declarations in one place, the ones waiting for staff first. */
export function NotPlayedQueue({ result, filter, decideAction }: {
  result: AdminSatisfactionResult<AdminNotPlayedQueue>; filter: NotPlayedQueueFilter; decideAction: DecideNotPlayedAction
}) {
  const router = useRouter()
  const data = result.status === "ready" ? result.data : null
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  return <main className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
    <header>
      <p className="text-xs font-medium text-primary">匹配活动 · 需要工作人员确认</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">未成行申报</h1>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">玩家申报“本次没有玩成”后，如果同组成员没有全部申报，本场的评分要求会保留，玩家要等这里确认后才能报名下一场。请联系该组核实后处理。</p>
    </header>
    {!data ? <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm leading-6 text-amber-950">未成行申报列表的数据库升级尚未就绪。单场活动的申报仍可在“活动互评”里查看和处理。</div> : <>
      <nav aria-label="筛选" className="flex flex-wrap items-center gap-2">
        <Link href={href("pending")} aria-current={filter === "pending" ? "page" : undefined} className={tab(filter === "pending")}>待确认（{data.pendingCount}）</Link>
        <Link href={href("all")} aria-current={filter === "all" ? "page" : undefined} className={tab(filter === "all")}>全部</Link>
        <Link href="/admin/activity-reviews/satisfaction" className="ml-auto inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline">查看活动满意度</Link>
      </nav>
      <section className="rounded-xl border border-border bg-card p-5">
        <ActivityNotPlayedList rows={data.rows} canManage decideAction={decideAction} onSaved={() => router.refresh()} embedded={false}
          emptyText={filter === "pending" ? "没有等待确认的未成行申报。" : "还没有未成行申报。"} />
      </section>
      {pages > 1 ? <nav aria-label="分页" className="flex items-center justify-between text-sm">
        {data.page > 1 ? <Link href={href(filter, data.page - 1)} className="font-medium text-primary hover:underline">上一页</Link> : <span />}
        <span className="tabular-nums text-muted-foreground">第 {data.page} / {pages} 页 · 共 {data.total} 条</span>
        {data.page < pages ? <Link href={href(filter, data.page + 1)} className="font-medium text-primary hover:underline">下一页</Link> : <span />}
      </nav> : null}
    </>}
  </main>
}
