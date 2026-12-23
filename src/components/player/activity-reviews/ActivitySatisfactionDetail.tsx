"use client"

import { useState } from "react"
import { SATISFACTION_NOTE_MAX, SATISFACTION_PRAISE_FROM, SATISFACTION_TAGS } from "@/lib/activity-satisfaction/constants"
import type { ActivitySatisfactionCopy } from "@/lib/activity-satisfaction/copy"
import type { SatisfactionKind } from "@/lib/activity-satisfaction/types"

/** Optional reasons shown after a star is saved. Nothing here is required. */
export function ActivitySatisfactionDetail({ kind, stars, tags, note, busy, copy, onToggleTag, onNoteChange, onDone }: {
  kind: SatisfactionKind; stars: number; tags: string[]; note: string; busy: boolean; copy: ActivitySatisfactionCopy
  onToggleTag: (tag: string) => void; onNoteChange: (note: string) => void; onDone: () => void
}) {
  const [noteOpen, setNoteOpen] = useState(note.length > 0)
  const length = Array.from(note).length
  return <div className="space-y-2 border-t border-border pb-2 pt-3">
    <p className="text-xs text-muted-foreground">{stars >= SATISFACTION_PRAISE_FROM ? copy.praise : copy.improve}<span className="ml-1">{copy.tagsHint}</span></p>
    <div className="flex flex-wrap gap-2">
      {SATISFACTION_TAGS[kind].map((tag) => {
        const on = tags.includes(tag)
        return <button key={tag} type="button" aria-pressed={on} disabled={busy} onClick={() => onToggleTag(tag)}
          className={`min-h-9 rounded-full border px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${on ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-foreground"}`}>
          {copy.tags[tag] ?? tag}
        </button>
      })}
    </div>
    {noteOpen && <textarea aria-label={copy.addNote} value={note} onChange={(event) => onNoteChange(event.target.value)} disabled={busy} rows={2}
      maxLength={SATISFACTION_NOTE_MAX * 2} placeholder={copy.notePlaceholder[kind]}
      className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm leading-6 outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20" />}
    {kind === "event" && <p className="text-[11px] leading-5 text-muted-foreground">{copy.anonymous}</p>}
    <div className="flex items-center justify-between">
      {noteOpen ? <span className={`text-[11px] tabular-nums ${length > SATISFACTION_NOTE_MAX ? "text-destructive" : "text-muted-foreground"}`}>{length} / {SATISFACTION_NOTE_MAX}</span>
        : <button type="button" onClick={() => setNoteOpen(true)} className="inline-flex min-h-9 items-center text-xs font-medium text-primary underline underline-offset-4">{copy.addNote}</button>}
      <button type="button" disabled={busy || length > SATISFACTION_NOTE_MAX} aria-busy={busy} onClick={onDone}
        className="inline-flex min-h-9 items-center rounded-lg bg-primary/10 px-4 text-xs font-semibold text-primary disabled:opacity-50">{busy ? copy.saving : copy.done}</button>
    </div>
  </div>
}
