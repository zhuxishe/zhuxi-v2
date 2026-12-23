"use client"

import { Star } from "lucide-react"

/** Five whole stars. Deliberately unlike the half-point slider used for people. */
export function ActivitySatisfactionStars({ value, onPick, disabled = false, groupLabel, starLabel }: {
  value: number | null; onPick: (stars: number) => void; disabled?: boolean
  groupLabel: string; starLabel: (stars: number) => string
}) {
  return <div role="radiogroup" aria-label={groupLabel} className="flex shrink-0 items-center">
    {[1, 2, 3, 4, 5].map((stars) => <button key={stars} type="button" role="radio" aria-checked={value === stars} aria-label={starLabel(stars)}
      disabled={disabled} onClick={() => onPick(stars)}
      className="inline-flex h-11 w-10 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-default">
      <Star aria-hidden="true" strokeWidth={1.5} className={`size-7 ${value !== null && stars <= value ? "fill-primary text-primary" : "text-muted-foreground/45"}`} />
    </button>)}
  </div>
}
