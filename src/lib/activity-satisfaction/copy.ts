import type { NotPlayedReason, SatisfactionKind } from "./types"

type ReasonCopy = Record<NotPlayedReason, { label: string; hint?: string }>
const zh = {
  ask: { event: "这次活动满意吗？", matching: "匹配体验满意吗？" } as Record<SatisfactionKind, string>,
  short: { event: "活动满意度", matching: "匹配满意度" } as Record<SatisfactionKind, string>,
  starLabel: (n: number) => `${n} 星`, starsGroup: "满意度",
  praise: "哪里做得好？", improve: "哪里可以改进？", tagsHint: "选填，可多选",
  tags: {
    content: "内容玩法", organization: "组织流程", atmosphere: "现场氛围", venue: "时间地点", value: "费用价值",
    script: "剧本内容", schedule: "时间安排", partner: "搭档匹配", contact: "联系沟通",
  } as Record<string, string>,
  addNote: "补充一句", notePlaceholder: { event: "想对主办方说的话（选填）", matching: "想对我们说的话（选填）" } as Record<SatisfactionKind, string>,
  anonymous: "主办方看不到是谁打的分。", done: "完成", saving: "保存中…", saved: "已保存", edit: "修改",
  closed: "评价已截止，不能再修改。",
  reviewedNone: "还没有评价玩家", reviewed: (count: number) => `你已评价 ${count} 位玩家`, privacy: "不会向对方或其他玩家公开",
  notPlayedEntry: "本次没有玩成？", notPlayedTitle: "本次为什么没有玩成？",
  notPlayedHint: { pair: "对方看不到你的选择。工作人员可能联系双方核实。", group: "组员看不到你的选择。工作人员可能联系组员核实。" },
  reasons: {
    pair: {
      schedule: { label: "双方时间没约上" }, other_notice: { label: "对方有事", hint: "提前告知了" },
      other_noshow: { label: "对方爽约", hint: "没来或一直不回复" }, self_notice: { label: "我有事", hint: "提前告知了" },
      self_noshow: { label: "我爽约了", hint: "没去或没回复" }, other: { label: "其他原因" },
    } as ReasonCopy,
    group: {
      schedule: { label: "大家时间没约上" }, other_notice: { label: "有组员有事", hint: "提前告知了" },
      other_noshow: { label: "有组员爽约", hint: "没来或一直不回复" }, self_notice: { label: "我有事", hint: "提前告知了" },
      self_noshow: { label: "我爽约了", hint: "没去或没回复" }, other: { label: "其他原因" },
    } as ReasonCopy,
  },
  needsNote: "需说明", who: "是哪位组员？", whoRequired: "必选，可多选", note: "说明", required: "必填", optional: "选填",
  noteRequiredPlaceholder: (min: number) => `请写明具体情况（${min} 字以上），例如何时告知、什么原因`, noteOptionalPlaceholder: "可以补充具体经过",
  remaining: (count: number) => `还差 ${count} 字`, cancel: "取消", submit: "提交", submitting: "提交中…",
  played: "其实玩成了，改为打分",
  notPlayed: "本次未成行",
  exempt: "不用给活动打分，本场也不再要求评价搭档。",
  waiting: { pair: "不用给活动打分。对方也填写未成行，或工作人员确认后，本场不再要求评价搭档。", group: "不用给活动打分。组员都填写未成行，或工作人员确认后，本场不再要求评价组员。" },
  rejected: "工作人员核实后，本场仍需评价一位搭档。",
  locked: "工作人员已处理，不能再修改。",
  errors: {
    closed: "当前不在评价时间内，无法保存。", conflict: "这条记录已在其他页面更新，请刷新后再修改。", locked: "工作人员已处理这条记录，不能再修改。",
    note: "请补充至少 10 个字的说明。", member: "请选择是哪位组员。", invalid: "请检查填写内容后重试。", network: "网络异常，请稍后重试。",
  },
}
const ja: typeof zh = {
  ask: { event: "満足度", matching: "満足度" }, short: { event: "イベント満足度", matching: "マッチング満足度" },
  starLabel: (n) => `星 ${n} つ`, starsGroup: "満足度",
  praise: "よかった点は？", improve: "改善してほしい点は？", tagsHint: "任意・複数選択可",
  tags: {
    content: "内容・遊び方", organization: "進行・運営", atmosphere: "会場の雰囲気", venue: "日時・場所", value: "参加費の納得感",
    script: "シナリオ", schedule: "日程調整", partner: "相手との相性", contact: "連絡のしやすさ",
  },
  addNote: "ひとこと追加", notePlaceholder: { event: "主催者へのメッセージ（任意）", matching: "運営へのメッセージ（任意）" },
  anonymous: "主催者には誰が付けた評価かわかりません。", done: "完了", saving: "保存中…", saved: "保存しました", edit: "変更",
  closed: "受付が終了したため、変更できません。",
  reviewedNone: "まだ評価していません", reviewed: (count) => `${count} 人を評価済み`, privacy: "相手やほかの参加者には公開されません",
  notPlayedEntry: "今回は実施できなかった？", notPlayedTitle: "実施できなかった理由",
  notPlayedHint: { pair: "選んだ内容は相手には表示されません。運営から双方に確認の連絡をすることがあります。", group: "選んだ内容はメンバーには表示されません。運営からメンバーに確認の連絡をすることがあります。" },
  reasons: {
    pair: {
      schedule: { label: "日程が合わなかった" }, other_notice: { label: "相手の都合", hint: "事前に連絡あり" },
      other_noshow: { label: "相手が来なかった", hint: "無断欠席・返信なし" }, self_notice: { label: "自分の都合", hint: "事前に連絡した" },
      self_noshow: { label: "自分が行かなかった", hint: "無断欠席・未返信" }, other: { label: "その他" },
    },
    group: {
      schedule: { label: "全員の日程が合わなかった" }, other_notice: { label: "メンバーの都合", hint: "事前に連絡あり" },
      other_noshow: { label: "メンバーが来なかった", hint: "無断欠席・返信なし" }, self_notice: { label: "自分の都合", hint: "事前に連絡した" },
      self_noshow: { label: "自分が行かなかった", hint: "無断欠席・未返信" }, other: { label: "その他" },
    },
  },
  needsNote: "説明が必要", who: "どのメンバーですか？", whoRequired: "必須・複数選択可", note: "説明", required: "必須", optional: "任意",
  noteRequiredPlaceholder: (min) => `いつ連絡したか、理由など、具体的な状況をお書きください（${min}文字以上）`, noteOptionalPlaceholder: "経緯を補足できます",
  remaining: (count) => `あと ${count} 文字`, cancel: "キャンセル", submit: "送信", submitting: "送信中…",
  played: "実施できたので、評価に変更する",
  notPlayed: "今回は未実施",
  exempt: "満足度の入力は不要です。このイベントでは相手の評価も求められません。",
  waiting: { pair: "満足度の入力は不要です。相手も未実施と回答するか、運営が確認すると、相手の評価は求められなくなります。", group: "満足度の入力は不要です。メンバー全員が未実施と回答するか、運営が確認すると、メンバーの評価は求められなくなります。" },
  rejected: "運営による確認の結果、このイベントでは引き続き一人の評価が必要です。",
  locked: "運営が対応済みのため、変更できません。",
  errors: {
    closed: "現在は受付時間外のため、保存できません。", conflict: "別の画面で更新されています。ページを再読み込みしてください。", locked: "運営が対応済みのため、変更できません。",
    note: "10 文字以上の説明を入力してください。", member: "該当するメンバーを選んでください。", invalid: "入力内容を確認してください。", network: "通信エラーが発生しました。しばらくしてからお試しください。",
  },
}
export function activitySatisfactionCopy(locale: string) { return locale === "ja" ? ja : zh }
export type ActivitySatisfactionCopy = typeof zh
export function activitySatisfactionError(error: string | undefined, locale: string) {
  const copy = activitySatisfactionCopy(locale).errors
  if (/SATISFACTION_LOCKED/.test(error ?? "")) return copy.locked
  if (/SATISFACTION_NOTE_REQUIRED/.test(error ?? "")) return copy.note
  if (/SATISFACTION_MEMBER_REQUIRED/.test(error ?? "")) return copy.member
  if (/VERSION_CONFLICT/.test(error ?? "")) return copy.conflict
  if (/SATISFACTION_(CLOSED|UNAVAILABLE)|NOT_ELIGIBLE|UNAVAILABLE|AUTH_REQUIRED/.test(error ?? "")) return copy.closed
  if (/INVALID/.test(error ?? "")) return copy.invalid
  return copy.network
}
