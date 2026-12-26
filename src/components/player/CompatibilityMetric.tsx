"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"
import { ChevronRight, CircleHelp, Clock3 } from "lucide-react"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import type { CompatibilityState } from "@/lib/profile/types"
import { cn } from "@/lib/utils"

interface Props {
  variant: "home" | "profile" | "community"
  state?: CompatibilityState
  score: number | null
}

export function CompatibilityMetric({ variant, state, score }: Props) {
  const t = useTranslations("compatibility")
  const status = useTranslations("playerHome.status")
  const home = variant === "home"
  const legacy = state === undefined
  const published = (legacy || state === "published") && score != null && Number.isFinite(score) && score >= 1 && score <= 5
  const display = published ? score.toFixed(1)
    : state === "locked" || state === "accumulating" ? t(state) : t("pending")
  const className = cn(
    "group min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset",
    home ? "block pr-5 text-left" : "flex min-h-11 flex-col items-center justify-center border-l border-border px-1 text-center",
    !home && !legacy && "transition-colors hover:bg-muted/30 active:bg-muted/50",
  )
  const content = home ? (
    <>
      <span className="block text-xs text-muted-foreground">{t("label")}</span>
      <strong className="mt-1.5 block truncate text-xl font-semibold leading-7 tracking-tight text-foreground">
        {published ? t("score", { score: display }) : display}
      </strong>
      <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-primary">
        <span className="truncate">{legacy ? status(published ? "viewProfile" : "viewMatches") : t("help")}</span>
        <ChevronRight className="size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
      </span>
    </>
  ) : (
    <>
      <span className="inline-flex items-center gap-1 text-[11px] leading-4 text-muted-foreground">
        {t("label")}
        {!legacy && <CircleHelp className="size-3" aria-hidden="true" />}
      </span>
      <span className={cn("mt-1 max-w-full break-words font-semibold leading-5 text-primary",
        !published ? "text-xs" : variant === "profile" ? "text-base" : "text-sm")}>
        {display}
      </span>
    </>
  )

  // Keep the old navigation until the database supplies the new publication state.
  if (legacy) return home
    ? <Link className={className} href={published ? "/app/profile" : "/app/matches#matching"}>{content}</Link>
    : <div className={className}>{content}</div>

  return (
    <Dialog>
      <DialogTrigger className={cn(className, "cursor-pointer")}>{content}</DialogTrigger>
      <DialogContent showCloseButton={false} className="max-h-[85dvh] gap-4 overflow-y-auto rounded-2xl bg-card p-5">
        <div className="flex items-center justify-between gap-2">
          <DialogTitle className="font-semibold leading-6">{t("title")}</DialogTitle>
          <span className="shrink-0 font-semibold text-primary">{published ? t("score", { score: display }) : display}</span>
        </div>
        <DialogDescription className="space-y-2 leading-6 text-foreground">
          {state === "locked" && <span className="block">{t("start")}</span>}
          <span className="block text-balance">{t("threshold")}</span>
        </DialogDescription>
        <p className="flex items-start gap-2 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">
          <Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t("schedule")}
        </p>
        <DialogClose className="min-h-11 cursor-pointer rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          {t("close")}
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}
