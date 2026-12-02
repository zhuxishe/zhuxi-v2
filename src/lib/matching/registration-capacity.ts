import type { RoundRecord } from "@/types/matching-round"

export interface RoundRegistrationCapacity {
  limit: number
  count: number
  isRegistered: boolean
}

export type PlayerCapacityRound = RoundRecord & { capacity?: RoundRegistrationCapacity }

export function isRoundCapacityFull(capacity?: RoundRegistrationCapacity | null) {
  return Boolean(capacity && capacity.count >= capacity.limit)
}

export function capacityBadgeText(
  capacity: RoundRegistrationCapacity | undefined,
  t: (key: "fullBadge" | "last" | "remaining", values?: Record<string, number>) => string,
) {
  if (!capacity || capacity.isRegistered) return undefined
  const remaining = capacity.limit - capacity.count
  if (remaining <= 0) return t("fullBadge", { count: capacity.count, limit: capacity.limit })
  return remaining === 1 ? t("last") : t("remaining", { remaining })
}
