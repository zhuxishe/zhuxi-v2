"use client"

import { useEffect, useState } from "react"
import { readMyRoundCapacity } from "@/app/app/matching/survey/capacity-actions"
import type { RoundRegistrationCapacity } from "./registration-capacity"

/** Refresh only availability; a seat opening never remounts an in-progress form. */
export function useRoundCapacity(roundId: string, initial: RoundRegistrationCapacity | undefined, open: boolean) {
  const [capacity, setCapacity] = useState(initial ?? null)
  const [rejectedFull, setRejectedFull] = useState(false)
  const limited = Boolean(capacity)
  useEffect(() => {
    if (!open) return
    let active = true
    let inFlight = false
    async function refresh() {
      if (document.hidden || inFlight) return
      inFlight = true
      try {
        const fresh = await readMyRoundCapacity(roundId)
        if (active) {
          setCapacity(fresh)
          setRejectedFull(false)
        }
      } catch {
        // Keep the last known state until a subsequent check succeeds.
      } finally {
        inFlight = false
      }
    }
    if (rejectedFull) void refresh()
    const timer = limited || rejectedFull ? window.setInterval(refresh, 20_000) : undefined
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [roundId, limited, rejectedFull, open])
  return { capacity, rejectedFull, setRejectedFull }
}
