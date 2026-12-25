/** Wording for matching activities, where a player reviews only their own group. */
export function groupReviewCopy(locale: string, groupSize: number) {
  const pair = groupSize === 2
  return locale === "ja" ? {
    title: pair ? "マッチングした相手" : "同じグループのメンバー",
    count: (count: number) => `${count} 人`,
    choose: pair ? "上の相手のカードを選んでください" : "評価するメンバーを選んでください",
    chooseHint: "カードを選ぶと、評価とコメントを入力できます。",
    empty: pair ? "現在、評価できる相手がいません" : "現在、評価できるメンバーがいません",
    emptyHint: "相手のアカウント状況が変わったため、このイベントの評価は不要です。今後の参加申込にも影響しません。",
    added: "当日追加の参加者",
    addedHint: "運営が当日の参加者として追加した方です。グループには入っていませんが、交流があれば評価できます。",
  } : {
    title: pair ? "你的搭档" : "你的同组成员",
    count: (count: number) => `${count} 位`,
    choose: pair ? "点击上方搭档的卡片" : "先选择一位同组成员",
    chooseHint: "点击卡片后，在这里填写评分与评论。",
    empty: pair ? "搭档目前无法评价" : "同组成员目前无法评价",
    emptyHint: "对方的账号状态已变化，本场不需要你评价，也不影响之后报名。",
    added: "临时补录的参与者",
    addedHint: "由工作人员补录到场，没有分组。如果当天有过互动，也可以评价。",
  }
}
