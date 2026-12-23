"use client"

import { useRouter } from "next/navigation"
import type { AdminActivityReviewsData } from "@/lib/activity-reviews/types"
import type { AdminReviewRequirementsResult } from "@/lib/activity-reviews/requirements"
import type { AdminActivitySatisfaction } from "@/lib/activity-satisfaction/types"
import { ActivityReviewsDashboard, type AdminActivityReviewActions } from "./ActivityReviewsDashboard"

export function AdminActivityReviewsClient({ data, actions, requirements, satisfaction }: { data: AdminActivityReviewsData; actions: AdminActivityReviewActions; requirements?: AdminReviewRequirementsResult; satisfaction?: AdminActivitySatisfaction | null }) {
  const router = useRouter()
  return <ActivityReviewsDashboard key={data.context?.roundId ?? "empty"} data={data} actions={actions} requirements={requirements} satisfaction={satisfaction} onNavigate={(href) => router.push(href)} onSaved={() => router.refresh()} />
}
