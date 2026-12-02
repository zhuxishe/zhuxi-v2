import { useEffect, useReducer, useState } from 'react'
import { fetchMiniRoundCapacity, type MiniRoundCapacity } from '../../lib/round-capacity'

export function useSurveyCapacity(roundId: string) {
  const [snapshot, setSnapshot] = useState<{ id: string; value: MiniRoundCapacity | null } | null>(null)
  const [refreshNumber, refresh] = useReducer((n: number) => n + 1, 0)
  const capacity = snapshot?.id === roundId ? snapshot.value : null
  const limited = !!capacity
  useEffect(() => {
    if (!roundId) return
    let active = true
    let loading = false
    async function read() {
      if (loading) return
      loading = true
      try {
        const value = await fetchMiniRoundCapacity(roundId)
        if (active) setSnapshot({ id: roundId, value })
      } catch (error) {
        console.warn('暂时无法读取报名名额', error)
      } finally {
        loading = false
      }
    }
    void read()
    const timer = limited ? setInterval(read, 20_000) : undefined
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [roundId, refreshNumber, limited])
  return { capacity, refresh }
}
