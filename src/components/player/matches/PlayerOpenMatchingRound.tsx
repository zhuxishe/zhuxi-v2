"use client"

import { useLocale, useTranslations } from "next-intl"
import { MatchingSurveyLink } from "@/components/player/MatchingSurveyLink"
import { capacityBadgeText, isRoundCapacityFull, type RoundRegistrationCapacity } from "@/lib/matching/registration-capacity"
import { roundHref } from "@/lib/matching/round-display"
import { formatSurveyTime, type SurveyWindow } from "@/lib/matching/survey-window"
import { useSurveyWindow } from "@/lib/matching/use-survey-window"

interface Props {
  round: SurveyWindow & { id: string; title: string; capacity?: RoundRegistrationCapacity }
  initialNow: string
}

export function PlayerOpenMatchingRound({ round, initialNow }: Props) {
  const t = useTranslations("rounds")
  const capT = useTranslations("roundCapacity")
  const capacityLabel = capacityBadgeText(round.capacity, capT)
  const locale = useLocale()
  const state = useSurveyWindow(round, initialNow)
  if (state !== "open") return null

  const titleId = `open-matching-title-${round.id}`
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-primary/15 bg-card px-3 py-2.5">
      <div className="min-w-0 flex-1 basis-44">
        <h3 id={titleId} className="break-words text-sm font-semibold">{round.title}</h3>
        {capacityLabel && <p className="mt-1 text-xs font-semibold text-primary">{capacityLabel}</p>}
        <p className="mt-1 text-xs text-muted-foreground">{t("deadline", { time: formatSurveyTime(round.survey_end, locale) })}</p>
      </div>
      <MatchingSurveyLink
        href={roundHref(round.id)}
        aria-describedby={titleId}
        className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        {isRoundCapacityFull(round.capacity) ? capT("viewDetails") : t("cta.matching")}
      </MatchingSurveyLink>
    </li>
  )
}
