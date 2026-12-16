export const ACTIVITY_COMMENT_MAX_LENGTH = 500

/** Counts visible characters the same way the database does: code points, without outer whitespace. */
export function activityCommentLength(comment: string) {
  return Array.from(comment.trim()).length
}

/** Zero means the activity keeps optional comments or the requirement is already met. */
export function missingCommentLength(comment: string, minLength = 0) {
  return Math.max(0, minLength - activityCommentLength(comment))
}

export function requiredCommentCopy(locale: string, minLength: number) {
  return locale === "ja" ? {
    required: "必須",
    placeholder: `今回この方と過ごした感想や、イベントでの感想・ご提案をお書きください（${minLength}文字以上）`,
    remaining: (count: number) => `あと ${count} 文字`,
    tooShort: (count: number) => `コメントは ${minLength} 文字以上で入力してください。あと ${count} 文字です。`,
    lateHint: `通常の評価期間は終了しました。実際に交流した参加者を一人評価すると、このイベントの評価要件を満たせます。${minLength} 文字以上のコメントが必要です。`,
  } : {
    required: "必填",
    placeholder: `请写下本次与这位玩家相处或活动中的感受、建议（${minLength} 字以上）`,
    remaining: (count: number) => `还差 ${count} 字`,
    tooShort: (count: number) => `文字评价至少写 ${minLength} 字，还差 ${count} 字。`,
    lateHint: `正常评价时间已截止。你仍可给一位实际交流过的参与者补交评分，完成本场的报名评分要求；需写 ${minLength} 字以上评语。`,
  }
}
