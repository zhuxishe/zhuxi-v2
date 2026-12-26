"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/lib/auth/admin"
import { validatePublicationChange } from "@/lib/member-master/peer-publication"
import { createClient } from "@/lib/supabase/server"
import type { PeerPublicationChange } from "@/types/admin-peer-publication"

type SaveResult = { success: true } | { success: false; error: string }
const DENIED = "仅超级管理员可以调整合拍分。"

export async function savePeerPublication(input: PeerPublicationChange): Promise<SaveResult> {
  const admin = await requireAdmin()
  if (admin.role !== "super_admin") return { success: false, error: DENIED }
  const invalid = validatePublicationChange(input)
  if (invalid) return { success: false, error: invalid }

  const db = await createClient() as unknown as {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ error: { code?: string; message: string } | null }>
  }
  const { error } = await db.rpc("admin_set_peer_publication", {
    p_member_id: input.memberId, p_mode: input.mode, p_score: input.score,
    p_reason: input.reason.trim(), p_note: input.note.trim(), p_version: input.version,
  })
  if (error) {
    if (error.code === "42501") return { success: false, error: DENIED }
    if (error.message.includes("PEER_PUBLICATION_CONFLICT")) return { success: false, error: "该成员的发布信息已有更新，请刷新并核对后重试。" }
    if (error.message.includes("PEER_NOT_PUBLISHED")) return { success: false, error: "该成员尚未公开合拍分，暂时无法调整。请刷新页面查看最新状态。" }
    return { success: false, error: "保存失败，请刷新页面核对发布状态后重试。" }
  }

  revalidatePath("/admin/peer-scores")
  revalidatePath(`/admin/peer-scores/${input.memberId}`)
  revalidatePath(`/admin/members/${input.memberId}`)
  revalidatePath("/app")
  revalidatePath("/app/profile")
  revalidatePath("/app/community/profile/[memberId]", "page")
  return { success: true }
}
