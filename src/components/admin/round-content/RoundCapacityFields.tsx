"use client"

import { useId } from "react"
import { MAX_ROUND_CAPACITY } from "@/lib/matching/admin-registration-capacity"

interface Props {
  value: string | null
  onChange: (value: string | null) => void
  error?: string
}

export function RoundCapacityFields({ value, onChange, error }: Props) {
  const id = useId()
  const enabled = value !== null
  return <div className="col-span-full grid gap-3 border-y border-border py-3">
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="text-sm font-medium">限制报名人数</label>
      {error ? <span className="text-xs text-muted-foreground">暂不可编辑</span> :
        <button id={id} type="button" role="switch" aria-checked={enabled} aria-describedby={`${id}-hint`}
          className={`relative h-[21px] w-9 shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${enabled ? "bg-primary" : "bg-muted-foreground/50"}`}
          onClick={() => onChange(enabled ? null : "")}>
          <span aria-hidden="true" className={`absolute top-[3px] size-[15px] rounded-full bg-white shadow-sm ${enabled ? "right-[3px]" : "left-[3px]"}`} />
        </button>}
    </div>
    {!error && enabled && <label className="flex items-center gap-3 text-sm">
      人数上限
      <input type="number" inputMode="numeric" required min={1} max={MAX_ROUND_CAPACITY} step={1} value={value}
        onChange={(event) => onChange(event.target.value)} className="w-20 rounded-lg border border-border bg-background px-2.5 py-1.5" />
      <span className="text-muted-foreground">人</span>
    </label>}
    <p id={`${id}-hint`} className="text-xs text-muted-foreground">{error ?? (enabled
      ? "名额满后暂停新报名。截止前有人取消，名额会重新开放。"
      : "关闭时，报名人数不限。")}</p>
  </div>
}
