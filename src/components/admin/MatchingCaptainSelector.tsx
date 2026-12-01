"use client"

import { useId, useState } from "react"
import { ChevronDown, Flag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { adminAuditReasonIsValid } from "@/lib/member-master/audit-reason"

interface Member { id: string; name: string }
type Props = {
  members: Member[]
  value: string | null
  label: string
  disabled?: boolean
} & (
  | { published?: false; onChange: (captainId: string | null) => void }
  | { published: true; initialReason: string; onSave: (captainId: string | null, reason: string) => void }
)

export function MatchingCaptainSelector(props: Props) {
  const { members, value, label, disabled } = props
  const radioName = useId()
  const [open, setOpen] = useState(false)
  const [candidate, setCandidate] = useState(value)
  const [reason, setReason] = useState("")
  const currentName = members.find((member) => member.id === value)?.name
  const auditReason = reason.trim() || (candidate ? "调整本组活动队长" : "清除本组活动队长")
  const openMenu = (next: boolean) => {
    if (next) {
      setCandidate(value)
      if (props.published) setReason(props.initialReason)
    }
    setOpen(next)
  }
  const select = (selected: string | null) => {
    if (props.published) setCandidate(selected)
    else {
      props.onChange(selected)
      setOpen(false)
    }
  }

  return <div className="inline-flex max-w-full items-center gap-2 text-xs">
    {!props.published && <span className="inline-flex items-center gap-1 text-muted-foreground"><Flag className="size-3.5" />队长</span>}
    <Popover open={open} onOpenChange={openMenu}>
      <PopoverTrigger type="button" disabled={disabled} aria-label={label + "的队长，" + (currentName || "未指定")}
        className="inline-flex min-h-8 min-w-24 max-w-full items-center justify-between gap-2 rounded-md border bg-background px-2.5 text-left font-medium hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50">
        <span className="truncate">{currentName || (props.published ? "未指定" : "指定队长")}</span><ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      {open && <PopoverContent aria-label={label + "的队长"} className="w-56 space-y-3 p-3">
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-xs font-medium text-muted-foreground">从本组成员中选择</legend>
          <div className="max-h-48 overflow-y-auto">
            {[...members, { id: "", name: "不指定队长" }].map((member) => <label key={member.id} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted">
              <input type="radio" name={radioName} checked={(candidate ?? "") === member.id} onChange={() => select(member.id || null)} className="shrink-0 accent-primary" />
              <span className="break-all">{member.name}</span>
            </label>)}
          </div>
        </fieldset>
        {props.published && <>
          <label className="block space-y-1 text-xs font-medium">操作理由（选填）
            <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="填写时为 4–500 个字符" className="w-full rounded-md border bg-background px-2 py-2 text-sm font-normal" />
          </label>
          <Button type="button" size="sm" disabled={disabled || candidate === value || !adminAuditReasonIsValid(auditReason)} onClick={() => { setOpen(false); props.onSave(candidate, auditReason) }}>保存本组队长</Button>
        </>}
      </PopoverContent>}
    </Popover>
  </div>
}
