"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { NOT_PLAYED_NAMES_OTHERS, NOT_PLAYED_NOTE_MIN, NOT_PLAYED_NOTE_REQUIRED, NOT_PLAYED_REASONS, SATISFACTION_NOTE_MAX } from "@/lib/activity-satisfaction/constants"
import type { ActivitySatisfactionCopy } from "@/lib/activity-satisfaction/copy"
import { missingNotPlayedNote } from "@/lib/activity-satisfaction/validation"
import type { NotPlayedReason, SatisfactionGroupMember, SatisfactionRecord } from "@/lib/activity-satisfaction/types"

export interface NotPlayedDraft { reason: NotPlayedReason; note: string; memberIds: string[] }

/** Asks why a matched group never met. The other members never see the answer. */
export function ActivityNotPlayedDialog({ open, group, record, busy, error, copy, onClose, onSubmit, onPlayed }: {
  open: boolean; group: SatisfactionGroupMember[]; record: SatisfactionRecord | null; busy: boolean; error: string | null
  copy: ActivitySatisfactionCopy; onClose: () => void; onSubmit: (draft: NotPlayedDraft) => void; onPlayed?: () => void
}) {
  const large = group.length > 1
  const labels = copy.reasons[large ? "group" : "pair"]
  const [reason, setReason] = useState<NotPlayedReason | null>(record?.reason ?? null)
  const [memberIds, setMemberIds] = useState<string[]>(record?.namedMemberIds ?? [])
  const [note, setNote] = useState(record?.note ?? "")
  const namesOthers = reason !== null && NOT_PLAYED_NAMES_OTHERS.includes(reason)
  const required = reason !== null && NOT_PLAYED_NOTE_REQUIRED.includes(reason)
  const missing = missingNotPlayedNote(reason, note)
  const length = Array.from(note.trim()).length
  const blocked = busy || reason === null || missing > 0 || length > SATISFACTION_NOTE_MAX || (large && namesOthers && memberIds.length === 0)

  return <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }}>
    <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] gap-3 overflow-y-auto rounded-2xl p-5 sm:max-w-md">
      <DialogTitle className="text-base font-semibold">{copy.notPlayedTitle}</DialogTitle>
      <DialogDescription className="text-xs leading-5">{copy.notPlayedHint[large ? "group" : "pair"]}</DialogDescription>
      <div role="radiogroup" aria-label={copy.notPlayedTitle} className="space-y-2">
        {NOT_PLAYED_REASONS.map((key) => {
          const on = reason === key
          return <button key={key} type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => { setReason(key); setMemberIds([]) }}
            className={`flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${on ? "border-primary bg-primary/5" : "border-border bg-card"}`}>
            <span aria-hidden="true" className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${on ? "border-primary" : "border-muted-foreground/50"}`}>{on && <span className="size-2 rounded-full bg-primary" />}</span>
            <span className="min-w-0 flex-1"><span className="font-medium">{labels[key].label}</span>{labels[key].hint && <span className="ml-2 text-xs text-muted-foreground">{labels[key].hint}</span>}</span>
            {NOT_PLAYED_NOTE_REQUIRED.includes(key) && <span className="shrink-0 text-[11px] text-muted-foreground">{copy.needsNote}</span>}
          </button>
        })}
      </div>
      {large && namesOthers && <div className="space-y-2">
        <p className="text-xs font-medium">{copy.who}<span className="ml-1 font-normal text-destructive">*{copy.whoRequired}</span></p>
        <div className="flex flex-wrap gap-2">{group.map((member) => {
          const on = memberIds.includes(member.memberId)
          return <button key={member.memberId} type="button" aria-pressed={on} disabled={busy}
            onClick={() => setMemberIds(on ? memberIds.filter((id) => id !== member.memberId) : [...memberIds, member.memberId])}
            className={`min-h-9 rounded-full border px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${on ? "border-primary bg-primary/10 text-primary" : "border-border bg-background"}`}>
            {member.fullName}
          </button>
        })}</div>
      </div>}
      {reason !== null && <div className="space-y-1.5">
        <label htmlFor="activity-not-played-note" className="flex items-center justify-between text-xs font-medium">{copy.note}
          {required ? <span className="font-normal text-destructive">*{copy.required}</span> : <span className="font-normal text-muted-foreground">{copy.optional}</span>}</label>
        <textarea id="activity-not-played-note" value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} rows={3} maxLength={SATISFACTION_NOTE_MAX * 2}
          placeholder={required ? copy.noteRequiredPlaceholder(NOT_PLAYED_NOTE_MIN) : copy.noteOptionalPlaceholder}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm leading-6 outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20" />
        <p className={`text-right text-[11px] tabular-nums ${length > SATISFACTION_NOTE_MAX ? "text-destructive" : "text-muted-foreground"}`}>{missing > 0 ? copy.remaining(missing) : `${length} / ${SATISFACTION_NOTE_MAX}`}</p>
      </div>}
      {error && <p role="alert" className="rounded-xl bg-destructive/5 p-3 text-sm leading-6 text-destructive">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <button type="button" disabled={busy} onClick={onClose} className="min-h-11 rounded-xl border border-border bg-background text-sm font-medium disabled:opacity-50">{copy.cancel}</button>
        <button type="button" disabled={blocked} aria-busy={busy} onClick={() => { if (reason !== null) onSubmit({ reason, note, memberIds: large && namesOthers ? memberIds : [] }) }}
          className="min-h-11 rounded-xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? copy.submitting : copy.submit}</button>
      </div>
      {onPlayed && <button type="button" disabled={busy} onClick={onPlayed} className="mx-auto inline-flex min-h-9 items-center text-xs font-medium text-primary underline underline-offset-4">{copy.played}</button>}
    </DialogContent>
  </Dialog>
}
