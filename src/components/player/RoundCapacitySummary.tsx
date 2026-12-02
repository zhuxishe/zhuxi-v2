"use client"

import { Users } from "lucide-react"
import { useTranslations } from "next-intl"
import type { RoundRegistrationCapacity } from "@/lib/matching/registration-capacity"

export function RoundCapacitySummary({ capacity }: { capacity: RoundRegistrationCapacity }) {
  const t = useTranslations("roundCapacity")
  const remaining = capacity.limit - capacity.count
  return <p aria-live="polite" className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
    <Users aria-hidden="true" className="size-4" />
    <span>{t("count", { count: capacity.count, limit: capacity.limit })}</span>
    {!capacity.isRegistered && <><span aria-hidden="true">·</span><strong className="text-foreground">
      {remaining <= 0 ? t("full") : remaining === 1 ? t("last") : t("remaining", { remaining })}
    </strong></>}
  </p>
}
