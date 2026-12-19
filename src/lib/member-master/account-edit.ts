import type { Member360 } from "@/types"

export const ACCOUNT_FIELDS = [
  ["email", "业务联系邮箱", true],
  ["user_id", "登录账号 ID（user_id）", true],
  ["line_user_id", "LINE 用户 ID", true],
  ["wechat_openid", "微信 OpenID", true],
  ["membership_type", "会员类型", false],
  ["record_source", "记录来源", false],
] as const

export type AccountField = (typeof ACCOUNT_FIELDS)[number][0]

export function normalizeAccountValue(field: AccountField, value: string) {
  return field === "email" || field === "user_id" ? value.trim().toLowerCase() : value.trim()
}

export function currentAccountValue({ member, account }: Member360, field: AccountField) {
  const values = {
    email: member.email,
    user_id: account?.userId,
    line_user_id: account?.lineUserId,
    wechat_openid: account?.wechatOpenid,
    membership_type: member.membershipType,
    record_source: member.recordSource,
  }
  return normalizeAccountValue(field, values[field] ?? "")
}
