import type { MiniRoundCapacity } from './round-capacity'

export interface MiniOpenRound {
  id: string
  round_name: string | null
  survey_end: string | null
  survey_start?: string | null
  status?: string | null
  purpose?: string | null
  content_config?: unknown
  config_revision?: number
  deleted_at?: string | null
  registrationCapacity?: MiniRoundCapacity | null
  previouslyCancelled?: boolean
}

export interface MiniRoundCardState {
  title: string
  roundName: string
  statusText: string
  statusTone: 'done' | 'todo'
  deadlineText: string | null
  canOpenSurvey: boolean
}

export function buildMiniRoundCardState(
  openRound: MiniOpenRound | null,
  hasSubmission: boolean
): MiniRoundCardState | null {
  if (!openRound) return null
  const capacity = openRound.registrationCapacity
  const submitted = capacity?.is_registered ?? hasSubmission
  let statusText = submitted ? '已提交 — 点击修改' : '未提交 — 点击填写'
  if (capacity && !submitted) {
    const remaining = capacity.capacity - capacity.registered_count
    if (remaining <= 0) statusText = `报名已满 · ${capacity.registered_count}/${capacity.capacity} 人 — 查看详情`
    if (remaining === 1) statusText = '仅剩 1 个名额 — 点击填写'
  }
  if (!submitted && openRound.previouslyCancelled) {
    statusText = capacity && capacity.registered_count >= capacity.capacity
      ? '报名已取消 · 当前名额已满' : '报名已取消 · 点击重新报名'
  }
  return {
    title: '当前匹配轮次',
    roundName: openRound.round_name || '匹配进行中',
    statusText,
    statusTone: submitted ? 'done' : 'todo',
    deadlineText: openRound.survey_end ? `截止: ${String(openRound.survey_end).slice(0, 10)}` : null,
    canOpenSurvey: true,
  }
}
