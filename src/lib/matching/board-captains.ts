import type { BoardCaptainAssignment, BoardDraft } from "./board-types"

/** The board also contains waiting pools and broken pairs. Only actual teams have captains. */
export function captainGroupKey(memberIds: readonly string[]): string {
  return [...memberIds].sort().join(",")
}

export function captainMap(assignments: readonly BoardCaptainAssignment[] = []): Record<string, string> {
  return Object.fromEntries(assignments.map(({ memberIds, captainId }) => [captainGroupKey(memberIds), captainId]))
}

export function boardCaptainAssignments(draft: BoardDraft): BoardCaptainAssignment[] {
  const captains = draft.captains
  if (!captains) return []
  const multis = draft.multiMode === "grouped" ? draft.multiGroups ?? [] : draft.multi ? [draft.multi] : []
  const entries = [...draft.duos, ...multis.filter((group) => group.memberIds.length >= 3)]
  return entries.flatMap(({ memberIds }) => {
    const captainId = captains[captainGroupKey(memberIds)]
    return memberIds.includes(captainId) ? [{ memberIds, captainId }] : []
  })
}

export function retainBoardCaptains(next: BoardDraft, source: BoardDraft = next): BoardDraft {
  if (source.captains === undefined) return next
  const assignments = boardCaptainAssignments({ ...next, captains: source.captains })
  return { ...next, captains: captainMap(assignments) }
}
