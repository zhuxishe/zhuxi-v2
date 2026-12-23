# 活动满意度与未成行申报

本功能随迁移 `20261223120000_activity_satisfaction.sql` 启用。迁移之后新建的活动采用；此前已有的活动（含草稿）保持原样，之后改名、开放、改期都不会切换。本文记录仓库实现，不代表正式库已应用迁移。

## 玩家端

- 入口在活动互评页 `/app/matches/rounds/[roundId]/reviews` 顶部，位于玩家名单之前。大型活动问“这次活动满意吗？”，匹配活动问“匹配体验满意吗？”。
- 1–5 整数星，点一下即保存。保存后展开选填标签和“补充一句”（最多 200 字），点“完成”收回一行。
- 4–5 星问“哪里做得好”，1–3 星问“哪里可以改进”。跨过这条线改星时清空已选标签。
- 选填。不计入报名评分要求，也不影响首页“待评价”提醒。
- 开放时间完全跟随互评：互评未开放、已截止或暂停时不能新增或修改，截止后没有补评。
- 有满意度卡片的活动，原“你已评价 N 位玩家＋隐私说明”提示框改为一行。旧活动页面不变。

标签用英文键保存，中日文案在 `src/lib/activity-satisfaction/copy.ts`：大型活动为 `content` `organization` `atmosphere` `venue` `value`，匹配活动为 `script` `schedule` `partner` `contact`。

## 未成行申报（仅匹配活动）

卡片星星下方的“本次没有玩成？”打开弹窗，单选原因：

| 键 | 双人组文案 | 说明文字 |
|---|---|---|
| `schedule` | 双方时间没约上 | 选填 |
| `other_notice` | 对方有事（提前告知了） | 选填 |
| `other_noshow` | 对方爽约（没来或一直不回复） | 必填，10 字以上 |
| `self_notice` | 我有事（提前告知了） | 必填，10 字以上 |
| `self_noshow` | 我爽约了（没去或没回复） | 必填，10 字以上 |
| `other` | 其他原因 | 必填，10 字以上 |

- 三人及以上的组，文案改为“有组员…”，选 `other_notice` 或 `other_noshow` 时必须选出是哪位组员。双人组自动记为搭档。
- 申报后不显示星星，这一条不计入满意度平均分。玩家在互评开放期间可以修改，或改回打分。
- 对方和组员看不到申报内容。
- 申报后首页不再提醒这一场待评价。

### 报名评分要求

- 同一发布分组的所有成员都申报未成行：自动免除本场评分要求，状态为 `not_played`。
- 只有部分成员申报：评分要求保留，等工作人员在后台确认。
- 工作人员可以“确认免除”或“不予免除”，须填写 4–500 字理由。一旦处理，玩家不能再修改这条申报。
- 有人改回打分或分组变化后，自动免除随之失效；工作人员的确认不受影响。
- 这里的任何操作都不写入合拍分、黑名单、处罚或通知。责任认定由工作人员人工判断。

## 后台

`/admin/activity-reviews` 选择活动后显示“活动满意度”：平均分、参评人数和参评率、1–2 星数量、星级分布、标签统计、全部评价，以及匹配活动的未成行申报列表。

- 不到 5 份或参评率不到一半时提示样本不足。
- 谁打了几星只有超级管理员能看到，由数据库判断。普通管理员拿到的数据里没有成员编号、姓名和时间。
- 未成行申报对所有管理员显示姓名，因为确认前需要联系该组。

### 跨活动入口

迁移 `20261223180000_activity_satisfaction_admin_views.sql` 增加两个页面，侧边栏「运营」下可进入：

- **未成行申报** `/admin/activity-reviews/not-played`：所有活动的申报集中在一页，默认只看待确认的，可切换到全部，每页 30 条。可以直接确认免除或不予免除。侧边栏在入口旁显示待确认数量；读取失败时不显示数字，不影响后台其他页面。
- **活动满意度** `/admin/activity-reviews/satisfaction`：每场活动一行，按结束时间从新到旧，列出平均分、参评人数和参评率、1–2 星数量、未成行和待确认数量。只有汇总数字，点活动名称进入单场详情。

申报状态新增 `reviewed`：玩家申报未成行后又自行评价了搭档，评分要求已经完成，不再需要工作人员确认，也不计入待确认数量。

测试账号只在测试活动里计入统计和列表；正式活动不包含测试账号。

## 数据与接口

- 版本开关：`private.round_review_versions.satisfaction_enabled`，创建活动时写入，之后不可修改。
- 数据：`private.round_satisfaction`（每人每场一条）和 `private.round_satisfaction_audit`。均启用 RLS，不向任何客户端角色授权。
- 实现位于非 API schema `activity_satisfaction`，公开入口为 SECURITY INVOKER 包装：
  `player_get_activity_satisfaction`、`player_save_activity_satisfaction`、`player_declare_activity_not_played`、`admin_get_activity_satisfaction`、`admin_decide_activity_not_played`，以及跨活动的 `admin_list_activity_not_played`、`admin_count_pending_activity_not_played`、`admin_list_activity_satisfaction_overview`。
- 迁移以文本补丁方式修改四个既有函数，基线不符时整条迁移回滚：`unified_peer_review.freeze_policy`、`unified_peer_review.track_round`、`registration_review_gate.requirement`（新增 `not_played` 状态）、`player_list_round_peer_review_events`（新增 `not_played` 字段）。
- 成员匿名化时清空其说明文字、处理理由和相关审计内容，并从他人的指认名单中移除。

## 发布顺序

先部署网页，再应用迁移。网页读不到新接口时不显示卡片，旧行为不变。旧版网页不认识 `not_played` 状态，所以不能反过来。

## 验证

```sh
pnpm exec vitest run
pnpm exec tsc --noEmit
PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node supabase/audits/activity-satisfaction-pglite.mjs
```

隔离数据库测试加载真实迁移，覆盖旧活动不受影响、开关不可改、评分校验与版本冲突、窗口关闭与暂停、未成行的说明与指认规则、单方与全组申报、工作人员确认与撤回、匿名化清理和权限。PGlite 为单连接，不代表真实并发测试。

## 2026-12-23 发布记录

- 本地：TypeScript 检查通过；全量 Vitest 362 个文件、3,937 项通过；仓库内已跟踪的 JS/TS 文件 ESLint 通过；`next build` 使用本机假地址构建通过（首次受 Google 字体下载失败影响，重试成功）。
- 隔离数据库：`activity-satisfaction-pglite.mjs` 60 项通过；报名评分要求、统一评分、互动确认、评语必填、合拍分目录五组既有回归不受影响。
- 界面：真实页面组件加浏览器内替身接口，手机 390px 下 18 项操作检查通过，无横向溢出。新活动未评分时整页高度与改动前相同。未用真实线上账号提交。
- 网页：提交 `0eb9a5c` 推送 main，CI 与 Vercel Production 部署成功。
- 正式库 `wjjhprflldvclulistcx`：在独立临时目录核对远端迁移历史，dry-run 只列出本条增量后应用。应用前后 22 个活动版本、284 条评分、互评设置、评分要求及 1 条免除记录的摘要一致；既有活动均未开启满意度；五个公开入口已注册，匿名角色不可调用，登录角色不可直接读表或调用内部函数；两张新表已启用 RLS。

### 同日：跨活动后台入口

- 本地：全量 Vitest 364 个文件、3,954 项通过；TypeScript 与 ESLint 通过；隔离数据库测试扩充到 75 项并通过。两个后台页面用真实组件加合成数据在 1280px 下截图核对，无横向溢出。未用真实线上账号操作。
- 网页：提交 `f92c1ea` 推送 main，CI 与 Vercel Production 部署成功。未登录访问两个新地址均跳转登录。
- 正式库：dry-run 只列出 `20261223180000_activity_satisfaction_admin_views.sql` 后应用。应用前后 22 个活动版本、286 条评分、评分要求及免除记录的摘要一致，满意度表仍为 0 行。三个新公开入口已注册，匿名角色不可调用；四个后台读取实现均先校验管理员身份。
