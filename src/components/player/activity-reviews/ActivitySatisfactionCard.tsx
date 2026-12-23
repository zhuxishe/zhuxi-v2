"use client"

import { useRef, useState } from "react"
import { Check } from "lucide-react"
import { declareActivityNotPlayedAction, saveActivitySatisfactionAction } from "@/app/app/matches/rounds/[roundId]/reviews/satisfaction-actions"
import { SATISFACTION_PRAISE_FROM } from "@/lib/activity-satisfaction/constants"
import { activitySatisfactionCopy, activitySatisfactionError } from "@/lib/activity-satisfaction/copy"
import type { ActivitySatisfactionState, DeclareNotPlayedAction, SatisfactionActionResult, SaveSatisfactionInput } from "@/lib/activity-satisfaction/types"
import { ActivityNotPlayedDialog, type NotPlayedDraft } from "./ActivityNotPlayedDialog"
import { ActivitySatisfactionDetail } from "./ActivitySatisfactionDetail"
import { ActivitySatisfactionStars } from "./ActivitySatisfactionStars"

type SaveAction = (input: SaveSatisfactionInput & { replacesNotPlayed?: boolean }) => Promise<SatisfactionActionResult>

/** One-row satisfaction rating of the activity itself. A star tap saves at once. */
export function ActivitySatisfactionCard({ roundId, initial, locale, saveAction = saveActivitySatisfactionAction, declareAction = declareActivityNotPlayedAction }: {
  roundId: string; initial: ActivitySatisfactionState; locale: string; saveAction?: SaveAction; declareAction?: DeclareNotPlayedAction
}) {
  const copy = activitySatisfactionCopy(locale)
  const [state, setState] = useState(initial)
  const [tags, setTags] = useState(initial.record?.tags ?? [])
  const [note, setNote] = useState(initial.record?.note ?? "")
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState(false)
  const [rateInstead, setRateInstead] = useState(false)
  const [pendingStars, setPendingStars] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const record = state.record
  const rated = record?.outcome === "rated" ? record : null
  const declared = record?.outcome === "not_played" && !rateInstead ? record : null
  const large = state.group.length > 1

  async function run(action: () => Promise<SatisfactionActionResult>) {
    if (inFlight.current) return null
    inFlight.current = true; setBusy(true); setError(null)
    try {
      const result = await action()
      if (!result.success || !result.state) { setError(activitySatisfactionError(result.error, locale)); return null }
      setState(result.state); setTags(result.state.record?.tags ?? []); setNote(result.state.record?.note ?? "")
      return result.state
    } catch { setError(copy.errors.network); return null }
    finally { inFlight.current = false; setBusy(false); setPendingStars(null) }
  }
  function save(stars: number, nextTags: string[], nextNote: string) {
    return run(() => saveAction({ roundId, stars, tags: nextTags, note: nextNote, expectedVersion: record?.version ?? 0, replacesNotPlayed: record?.outcome === "not_played" }))
  }
  async function pickStar(stars: number) {
    if (!state.canSubmit || inFlight.current) return
    if (rated?.stars === stars) { setOpen(true); return }
    // Tags answer a different question on each side of the praise threshold.
    const keep = rated !== null && (rated.stars ?? 0) >= SATISFACTION_PRAISE_FROM === stars >= SATISFACTION_PRAISE_FROM
    setPendingStars(stars)
    if (await save(stars, keep ? tags : [], note)) { setRateInstead(false); setOpen(true) }
  }
  async function finish() {
    if (!rated) return
    const changed = note.trim() !== rated.note || tags.length !== rated.tags.length || tags.some((tag) => !rated.tags.includes(tag))
    if (!changed || await save(rated.stars ?? 0, tags, note)) setOpen(false)
  }
  async function declare(draft: NotPlayedDraft) {
    const saved = await run(() => declareAction({ roundId, ...draft, expectedVersion: record?.version ?? 0 }))
    if (saved) { setAsking(false); setRateInstead(false); setOpen(false) }
  }
  const dialog = <ActivityNotPlayedDialog key={`${asking}:${record?.version ?? 0}`} open={asking} group={state.group} record={record?.outcome === "not_played" ? record : null}
    busy={busy} error={asking ? error : null} copy={copy} onClose={() => { setAsking(false); setError(null) }} onSubmit={declare}
    onPlayed={record?.outcome === "not_played" ? () => { setAsking(false); setError(null); setRateInstead(true) } : undefined} />

  if (!state.canSubmit && !record) return null
  if (declared) return <section aria-label={copy.short[state.kind]} className="rounded-2xl border border-border bg-card px-4 py-2">
    <div className="flex min-h-11 items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold"><Check className="size-4 shrink-0 text-primary" aria-hidden="true" />{copy.notPlayed}
        {declared.reason && <span className="truncate text-xs font-normal text-muted-foreground">· {copy.reasons[large ? "group" : "pair"][declared.reason].label}</span>}</span>
      {state.canSubmit && !declared.decision && <button type="button" onClick={() => setAsking(true)} className="inline-flex min-h-11 shrink-0 items-center px-1 text-xs font-medium text-primary underline underline-offset-4">{copy.edit}</button>}
    </div>
    <p className="pb-2 text-xs leading-5 text-muted-foreground">{declared.decision === "rejected" ? copy.rejected : state.reviewExempt ? copy.exempt : copy.waiting[large ? "group" : "pair"]}</p>
    {dialog}
  </section>

  return <section aria-label={copy.short[state.kind]} className="rounded-2xl border border-primary/20 bg-card px-4 py-2">
    <div className="flex items-center justify-between gap-1">
      <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">{rated && <Check className="size-4 shrink-0 text-primary" aria-hidden="true" />}{rated ? copy.short[state.kind] : copy.ask[state.kind]}</h2>
      <ActivitySatisfactionStars value={pendingStars ?? rated?.stars ?? null} onPick={pickStar} disabled={!state.canSubmit || busy} groupLabel={copy.starsGroup} starLabel={copy.starLabel} />
    </div>
    {!rated && state.canSubmit && state.canDeclareNotPlayed && <button type="button" disabled={busy} onClick={() => setAsking(true)}
      className="-mt-1 inline-flex min-h-8 items-center text-xs text-muted-foreground underline underline-offset-4">{copy.notPlayedEntry}</button>}
    {rated && open && state.canSubmit && <ActivitySatisfactionDetail kind={state.kind} stars={rated.stars ?? 0} tags={tags} note={note} busy={busy} copy={copy}
      onToggleTag={(tag) => setTags(tags.includes(tag) ? tags.filter((item) => item !== tag) : [...tags, tag])} onNoteChange={setNote} onDone={finish} />}
    {error && !asking && <p role="alert" className="mb-2 rounded-xl bg-destructive/5 p-3 text-xs leading-5 text-destructive">{error}</p>}
    {dialog}
  </section>
}
