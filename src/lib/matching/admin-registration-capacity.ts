export interface RoundCapacityChange {
  expected: number | null
  limit: number | null
}

export const INVALID_CAPACITY = "人数上限必须是大于 0 的整数。"
export const CAPACITY_UPGRADE_REQUIRED = "报名人数限制的数据库升级尚未完成。"
export const MAX_ROUND_CAPACITY = 2_147_483_647

export function validRoundCapacity(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_ROUND_CAPACITY)
}

export function capacitySaveError(error: { code?: string; message: string; details?: string }) {
  if (error.code === "PGRST202" || error.code === "42883") return CAPACITY_UPGRADE_REQUIRED
  if (error.message.includes("ROUND_CAPACITY_BELOW_COUNT")) {
    const count = error.details
    return count && /^\d+$/.test(count) ? `已有 ${count} 人报名，上限最低可设为 ${count} 人。` : "上限不能低于当前有效报名人数。"
  }
  if (error.message.includes("ROUND_CAPACITY_CHANGED")) return "报名人数上限已被其他管理员修改，请刷新后重试。"
  if (error.message.includes("ROUND_CONFIG_CHANGED")) return "内容已被其他管理员修改，请刷新后重试。"
  if (error.message.includes("ROUND_CAPACITY_INVALID")) return INVALID_CAPACITY
  if (error.message.includes("ROUND_CAPACITY_UNAVAILABLE")) return "该轮次当前无法设置报名人数限制，请刷新后核对。"
  return null
}
