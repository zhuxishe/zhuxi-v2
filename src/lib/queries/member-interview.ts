import { createClient } from "@/lib/supabase/server"
import { MemberCenterRpcError } from "./member-center"
import { isVersionTime } from "./member-approval"

interface InterviewClient {
  rpc(name: "admin_save_member_interview", args: {
    p_member_id: string
    p_evaluation: Record<string, unknown>
    p_reason: string
    p_expected_updated_at: string
    p_date_change?: { interview_date: string | null }
  }): PromiseLike<{
    data: { member_id: string; updated_at: string } | null
    error: { code?: string; message: string } | null
  }>
}

export async function saveMemberInterview(input: {
  memberId: string
  evaluation: Record<string, unknown>
  interviewDate?: string | null
  reason: string
  expectedUpdatedAt: string
}) {
  const client = await createClient() as unknown as InterviewClient
  const { data, error } = await client.rpc("admin_save_member_interview", {
    p_member_id: input.memberId,
    p_evaluation: input.evaluation,
    p_reason: input.reason,
    p_expected_updated_at: input.expectedUpdatedAt,
    ...(input.interviewDate === undefined ? {} : { p_date_change: { interview_date: input.interviewDate } }),
  })
  if (error) throw new MemberCenterRpcError("admin_save_member_interview", error)
  if (data?.member_id !== input.memberId.toLowerCase() || !isVersionTime(data.updated_at)) {
    throw new Error("Missing interview save confirmation")
  }
  return data.updated_at
}
