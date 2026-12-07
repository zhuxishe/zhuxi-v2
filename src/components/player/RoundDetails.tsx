"use client"

import { useLocale, useTranslations } from "next-intl"
import { UserRound } from "lucide-react"
import { localizeRoundText } from "@/lib/matching/round-config"
import { formatSurveyTime } from "@/lib/matching/survey-window"
import type { RoundContentConfig, RoundPurpose } from "@/types/matching-round"

interface Props {
  roundName: string
  organizerName?: string | null
  purpose: RoundPurpose
  config: RoundContentConfig
  surveyEnd: string
  full?: boolean
  showFormHeading?: boolean
}

/** Plain text content deliberately avoids treating administrator text as HTML. */
export function RoundDetails({ roundName, organizerName, purpose, config, surveyEnd, full = false, showFormHeading = true }: Props) {
  const t = useTranslations("survey")
  const activityT = useTranslations("activity")
  const capT = useTranslations("roundCapacity")
  const locale = useLocale()
  const introduction = localizeRoundText(config.introduction, locale)
  const details = (["location", "recruitmentCount", "fee", "notice"] as const)
    .map((key) => ({ key, value: localizeRoundText(config[key], locale) })).filter((item) => item.value)
  return (
    <div className="space-y-5">
      <div className="text-center">
        <h1 className="heading-display break-words text-xl">{locale === "ja" && config.titleJa.trim() ? config.titleJa : roundName}</h1>
        {organizerName && <p className="mt-2 flex items-center justify-center gap-1.5 text-[13px] leading-5 text-primary">
          <UserRound aria-hidden="true" className="size-3.5 shrink-0" /><span className="min-w-0 break-words">{activityT("organizerLabel")} · {organizerName}</span>
        </p>}
        {showFormHeading && purpose !== "announcement" && <p className="mt-1.5 text-xs tracking-wide text-muted-foreground">
          {purpose === "matching" ? t("heading") : full ? capT("activityHeading") : t("registration.heading")}
        </p>}
        <p className="mt-2 text-xs text-muted-foreground">
          {t(purpose === "announcement" ? "displayUntil" : "deadline", { time: formatSurveyTime(surveyEnd, locale) })}
        </p>
      </div>
      {introduction && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{introduction}</p>}
      {(config.eventStart || details.length > 0) && <dl className="space-y-4 rounded-xl border border-border bg-card p-4 text-sm">
        {config.eventStart && <div>
          <dt className="font-semibold">{t("details.time")}</dt>
          <dd className="mt-1 text-muted-foreground">{formatSurveyTime(config.eventStart, locale)}
            {config.eventEnd && ` – ${formatSurveyTime(config.eventEnd, locale)}`}
          </dd>
        </div>}
        {details.map(({ key, value }) => <div key={key}>
          <dt className="font-semibold">{t(`details.${key}`)}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{value}</dd>
        </div>)}
      </dl>}
      {purpose === "announcement" && <p className="text-sm text-muted-foreground">{t("announcementHint")}</p>}
    </div>
  )
}
