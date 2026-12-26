"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowDown, ArrowUp, Check, ChevronsUpDown } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  PEER_SCORE_DIRECTORY_STATUSES, PEER_SCORE_DIRECTORY_WINDOWS, PEER_SCORE_STATUS_LABELS, peerScoreDirectoryHref,
} from "@/lib/member-master/peer-score-directory-controls"
import type { PeerScoreDirectoryControls, PeerScoreDirectorySort } from "@/types/member-peer-score-directory"

const SORT_LABELS = {
  score: ["从高到低", "从低到高"],
  reviewer_count: ["从多到少", "从少到多"],
  activity_count: ["从多到少", "从少到多"],
  participation_count: ["从多到少", "从少到多"],
  review_count: ["从多到少", "从少到多"],
  sample_status: ["样本达标优先", "暂无有效评分优先"],
  latest_review_at: ["从新到旧（默认）", "从旧到新"],
} satisfies Record<PeerScoreDirectorySort, [string, string]>

export function PeerScoreColumnHeader({ column, label, controls }: {
  column: PeerScoreDirectorySort
  label: string
  controls: PeerScoreDirectoryControls
}) {
  const [open, setOpen] = useState(false)
  const sorted = controls.sort === column
  const DirectionIcon = sorted ? (controls.direction === "desc" ? ArrowDown : ArrowUp) : ChevronsUpDown
  const [descending, ascending] = SORT_LABELS[column]
  const isTime = column === "latest_review_at"
  const isStatus = column === "sample_status"
  const filterLabel = isStatus && controls.status !== "all" ? PEER_SCORE_STATUS_LABELS[controls.status]
    : isTime && controls.reviewWindow !== "all" ? PEER_SCORE_DIRECTORY_WINDOWS.find((item) => item.value === controls.reviewWindow)?.label
    : undefined

  function option(text: string, changes: Partial<PeerScoreDirectoryControls>, selected: boolean) {
    return <Link key={text} href={peerScoreDirectoryHref({ ...controls, ...changes }, 1)} prefetch={false} scroll={false}
      onClick={() => setOpen(false)} aria-current={selected || undefined}
      className="flex min-h-10 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary aria-[current=true]:font-medium aria-[current=true]:text-primary">
      {text}{selected && <Check className="size-4" aria-hidden="true" />}
    </Link>
  }

  return <div className={isTime ? "max-sm:col-span-2 lg:justify-self-end" : "lg:justify-self-center"}>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger type="button" className={`inline-flex min-h-10 w-full flex-col items-center justify-center rounded-md border border-border bg-background px-1 text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary lg:min-h-8 lg:w-auto lg:border-0 lg:bg-transparent lg:px-1 ${sorted || filterLabel ? "text-primary" : "text-muted-foreground"}`}>
        <span className="inline-flex items-center gap-1 whitespace-nowrap">{label}<DirectionIcon aria-hidden="true" className="size-3" /></span>
        {sorted && <span className="sr-only">，{controls.direction === "desc" ? descending : ascending}</span>}
        {filterLabel && <span className="whitespace-nowrap text-[11px] font-normal">{filterLabel}</span>}
      </PopoverTrigger>
      <PopoverContent aria-label={`${label}选项`} align={isTime ? "end" : "center"} className="w-48 max-h-[var(--available-height)] overflow-y-auto p-1.5">
        {(isStatus || isTime) && <div role="group" aria-label="筛选" className="mb-1.5 border-b border-border pb-1.5">
          <p className="px-2.5 py-1 text-xs text-muted-foreground">{isStatus ? "筛选样本状态" : "筛选评分时间"}</p>
          {isStatus && PEER_SCORE_DIRECTORY_STATUSES.map(({ value, label }) => option(label, { status: value }, controls.status === value))}
          {isTime && PEER_SCORE_DIRECTORY_WINDOWS.map(({ value, label }) => option(label, { reviewWindow: value }, controls.reviewWindow === value))}
        </div>}
        <div role="group" aria-label="排序">
          <p className="px-2.5 py-1 text-xs text-muted-foreground">{label}排序</p>
          {option(descending, { sort: column, direction: "desc" }, sorted && controls.direction === "desc")}
          {option(ascending, { sort: column, direction: "asc" }, sorted && controls.direction === "asc")}
          {!isTime && option("恢复默认排序", { sort: "latest_review_at", direction: "desc" }, controls.sort === "latest_review_at" && controls.direction === "desc")}
        </div>
      </PopoverContent>
    </Popover>
  </div>
}
