# 用户与成员主档案 v1：数据契约与发布手册

## 不变量

- `public.members.id` 是永久业务主键，也是 `/admin/members/[id]` 的路由 ID。
- `public.members.user_id` 只用于一对一关联 `auth.users.id`；禁止按邮箱、姓名自动绑定或合并。
- 一个自然人只有一个主档案，但可通过角色分配拥有 user、member、staff、admin 等多种职责。
- 账号、资料和审批是三条独立状态轴：
  - `account_status`: `unbound | active | suspended | closed`
  - `profile_stage`: `not_started | in_progress | submitted | complete`
  - `status`（既有审批状态）: `pending | approved | rejected | inactive`
- 旧成员、导入成员和未绑定账号的档案继续保留；疑似重复项只进入人工候选队列。
- 匿名社区作者映射不进入普通目录、360° 详情、搜索或统计。揭示必须由超级管理员针对有效举报填写理由，且产生审计事件。
- 审计事件只追加，不覆盖、不删除。恢复旧值等同一次新的、可追踪的修改。
- 匿名化后的主记录继续保留 canonical `members.id`，但解除 `user_id`、清除业务 PII，并以私有 Auth tombstone 阻止旧 JWT 重新创建第二条主记录；正常后台 RPC 不再返回该成员历史审计中的旧 PII。

## 权限边界

| 能力 | `admin` | `super_admin` |
|---|---:|---:|
| 查看非匿名 360° 档案 | 是 | 是 |
| 修改基本资料、申请、面试与日常运营字段 | 是，必须填写理由 | 是，必须填写理由 |
| 覆盖原始问卷、会员编号和账号生命周期 | 否 | 是，必须填写理由 |
| 绑定/解绑/合并账号 | 否 | 是，必须预检并审计 |
| 恢复审计事件 | 否 | 是，恢复本身新增事件 |
| 揭示被举报匿名内容的作者 | 否 | 是，需有效举报与理由 |
| 匿名化或硬删除预检 | 否 | 是 |

后台对两种角色统一显示为管理员；以上边界由数据库 RPC 再次验证，不能只依赖按钮显隐。

## 首次登录与分步保存

1. OAuth、邮箱确认或直接进入 `/app` 后，服务端幂等调用 `ensure_my_member_record()`。
2. 该调用只为当前 `auth.uid()` 创建安全默认主档案，不能提交审批结果、会员编号或其他人的 ID。
3. 初次表单的四个“下一步”分别调用 `save_my_onboarding_step()`；每一步独立事务保存。
4. 最后一页调用 `submit_my_onboarding()`；数据库完整校验通过后，才将资料标记为已提交并进入待审批。
5. 保存失败停留在当前步骤，之前成功保存的数据不回滚、不丢失。

## 旧成员与导入数据

- 每一行 `legacy_members` 都必须关联一个 `canonical_member_id`。已有有效 `claimed_by` 时沿用该成员；未认领记录创建 `record_source = 'legacy'`、`account_status = 'unbound'` 的账号外壳。
- 后续出现与既有外壳冲突的认领只创建人工重复候选，不能自动改指、合并或遗留无来源外壳。
- 旧档案原始字段只允许超级管理员读取；普通管理员在 360° 中只看去标识后的业务摘要。
- 超级管理员在 360° 中通过 `admin_upsert_legacy_member()` 修改 legacy 业务原始字段，并必须填写 4–500 字理由。authenticated 对基表的直接 INSERT/UPDATE/DELETE 均已撤销；`id`、canonical/认领关联、审核操作者与技术时间不可由客户端覆盖，认领审核人和审核时间由 RPC 自动维护。
- 不提供 legacy 硬删除 RPC：原始来源与 canonical 外壳必须保留，避免删除来源后留下无依据的主档案。需要纠正认领结论时使用状态、重复候选和专用关联流程。
- Excel 临时成员导入只允许超级管理员，必须填写 4–500 字理由。当前批量 service-role 写入与 authenticated 审计 RPC 无法组成同一事务；每条事件会标记 `atomic_with_service_write = false`，任何审计或补偿失败都必须作为失败返回并人工核对。

## 日常运营记录审计

- 以下 12 类成员关联运营数据的管理员 INSERT/UPDATE/DELETE 必须携带 4–500 字真人理由：动态统计、成员备注、互评、活动、匹配结果、两人关系、匹配会话、轮次问卷、玩家反馈、剧本阅读记录、Staff 资料、未匹配诊断。
- `audit_reason` 是瞬时传输列：数据库触发器把它转入 transaction-local setting 后立即清空，业务行不会重复保存理由。
- 没有 canonical 成员主体的运营写入（例如未绑定 Staff、空成员活动或初建匹配会话）写入 `private.subjectless_operational_audit_log`。该表只保存实际变化的紧凑业务字段及记录定位、原因、来源、操作者快照和时间；只追加、service-role 只读，不会与成员审计重复。
- 管理员删除活动使用 `admin_delete_activity_record()`；其他受支持的运营删除使用 `admin_delete_operational_record()`。禁止从后台直接 DELETE 以绕过理由与成员审计。
- 原始轮次问卷只有超级管理员可以在后台查看、覆盖或删除；普通管理员只能看到“已提交”的去敏历史。玩家只能在问卷开放时间内读取、创建或修改自己的提交，不能直接 DELETE，也不能改写 ID、成员/轮次外键、导入元数据或技术时间。
- `published_staff_profiles` 是未来动态 Staff 区块的唯一公开数据入口；`staff_profiles.member_id` 与 `audit_reason` 不授予匿名或普通认证客户端读取。当前仓库尚未把 `StaffSection` 挂载到公开 route，现有 organization 团队页仍使用静态 `TeamDepartmentGrid`，因此当前发布只验收 Data API 视图与后台 Staff 管理，不把首页展示误报为已接线。
- service-role 的既有系统流程若未提供理由，数据库记录紧凑且确定性的系统原因；它不冒充真人管理员理由。

## 管理员管理

- `admin` 与 `super_admin` 在普通后台身份展示中都显示为“管理员”；只有超级管理员能进入管理员白名单管理。
- 新增白名单、修改角色和删除管理员均通过窄 RPC 完成，必须填写 4–500 字理由并写入独立 append-only 审计。
- 三个 RPC 在同一事务 advisory lock 内检查“至少保留一位已绑定超级管理员”，并禁止超级管理员自降级或自删除；不得在应用层使用 count-then-update/delete 代替该约束。

## 账号生命周期与 Auth

- `suspended` / `closed`：服务端先调用 Supabase Auth Admin `updateUserById(..., { ban_duration })`，再写数据库状态；数据库失败会尝试恢复原 Auth ban 状态。
- `active`：先解除 Auth ban，再写数据库；关闭状态是数据库终态，不能通过该入口重新启用。
- 隐私匿名化：Auth ban → 数据库匿名化并解除 `user_id` → 硬删除 Auth 用户 → `admin_complete_member_auth_delete()` 写完成标记与审计。
- Auth 与 Postgres 无法组成单一事务。任何补偿、Auth 删除或完成标记失败都必须显示为“部分完成/需重试”，不能返回成功。
- Auth ban 不会主动撤销已经签发的 session；因此 Player 路由与所有数据 RLS 必须同时要求 `account_status = 'active'`。Auth tombstone 负责阻止已匿名化账号用旧 JWT 再建档。

Supabase 依据：[`auth.admin.updateUserById`](https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid) 支持服务端更新 ban；[Managing User Data](https://supabase.com/docs/guides/auth/managing-user-data) 明确说明临时 ban 阻止新登录，但不会撤销既有 session。

## 发布对象与环境不变量

本改动包含 Auth 用户回填、legacy canonical 外壳、权限收紧、RLS 与审计触发器，不允许在 Production 首次试跑，也不允许把连接 Production Supabase 的 Vercel Preview 称为“隔离 Preview”。每次发布必须在证据包中记录以下信息；只记录 project ref 与变量是否一致，不保存 key、JWT 或其他 secret：

| 环境 | Vercel Environment | Supabase project ref | 硬约束 |
|---|---|---|---|
| 隔离 Preview | `Preview` | `<PREVIEW_PROJECT_REF>` | 必须是可丢弃的独立分支/项目，不得等于 Production ref |
| Production | `Production` | `<PRODUCTION_PROJECT_REF>` | 必须是正式项目，不得接收 Preview 测试数据 |

- 从该环境实际生效的 `NEXT_PUBLIC_SUPABASE_URL` 主机名提取 project ref，并核对 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`（或 legacy anon key）与 `SUPABASE_SERVICE_ROLE_KEY` 均属于同一项目。不要在日志中输出 key 内容。
- 核对 Vercel 的 Preview/Production 变量作用域、branch override、`NEXT_PUBLIC_SITE_URL`、Supabase Auth redirect allow-list 与最终浏览器 URL；Vercel 显示 `Ready` 不能替代后端项目核对。
- 在测试前记录 Git commit SHA、Vercel deployment ID/URL、Supabase project ref 和迁移历史。页面、日志、SQL 结果必须能回溯到同一组标识。
- 若 `<PREVIEW_PROJECT_REF> = <PRODUCTION_PROJECT_REF>`、任一 ref 无法确认，或 Preview 使用了 Production 数据库，发布门禁立即失败；只能做只读检查，不得执行迁移、回填或测试写入。

## 本分支成员迁移顺序

在全新隔离数据库或尚未应用本功能的目标数据库中，按文件名顺序应用下列迁移。已经登记在目标迁移历史中的文件不得重复执行；禁止只挑最后一个 ACL 修复而跳过其依赖迁移。

1. `20260829175645_user_member_master_v1.sql`：主档案、回填、RPC、RLS、角色、审计与生命周期基线。
2. `20260830162310_admin_create_missing_member_identity.sql`：管理员首次编辑时补建缺失 identity。
3. `20260830163614_fix_member_restore_and_quiz_answers.sql`：恢复流程和原始问卷答案修正。
4. `20260830165712_restore_matching_table_acl.sql`：`match_rounds`、`match_sessions` 最小 Data API ACL 与策略修正。
5. `20260830174115_fix_operational_audit_trigger_record_scope.sql`：运营审计触发器记录作用域修正。
6. `20260830195942_explicit_data_api_acl_for_admin_surfaces.sql`：显式修复已确认的 Data API `42501`，并对 `scripts`、匹配、成员运营记录、玩家反馈、剧本游玩记录和问卷配置等 14 张直接访问表实施最小 ACL。匿名用户仅可读取 RLS 允许的已发布剧本；authenticated 与 service role 的权限按实际客户端操作逐表断言。
7. `20260830213104_production_baseline_reconciliation.sql`：不重放 `001`–`038`，只补齐已确认缺失的 `match_round_submissions.import_metadata`，安全回填空缺的面试官姓名，并在有限锁等待内断言六条成员迁移及其保留触发器链依赖的全部 46 个既有 relation、10 个既有 routine、7 条精确 trigger 绑定/事件/列范围、11 个 `ON CONFLICT` 唯一仲裁键及 `members(member_number)` 并发唯一键、审计 `id` 的 identity/唯一键/sequence 绑定、单选字段类型、Staff/往期活动及 route-only Storage 的命令与谓词。
8. `20260830214322_complete_release_dependency_and_staff_view_security.sql`：终态重验相同的 46 relation、10 routine、7 条 trigger、12 个唯一不变量、审计 identity/sequence、Storage 三条策略的命令与谓词及管理员 Auth 绑定唯一索引；随后把公开教职员视图改为 `security_invoker`，通过列级授权与 RLS 仅公开已发布的安全字段。
9. `20260831160822_normalize_legacy_service_role_acl.sql`：对已经应用成员主迁移的环境做 forward-only 权限归一化；先撤销 `service_role` 对 `legacy_members` 的全部历史表级权限，再只授予 `SELECT/INSERT/UPDATE`，并 fail-closed 断言没有 `DELETE/TRUNCATE/REFERENCES/TRIGGER`。成员主迁移本身也执行同一“先撤销、再最小授予”，保证全新环境不会在第 9 条之前失败。
10. `20260831164143_backfill_missing_member_submission_timestamps.sql`：对历史 `submitted`/`complete` 资料中缺失的 `submitted_at` 做幂等前向修复，按 `last_profile_saved_at → updated_at → created_at → statement_timestamp()` 顺序保留最接近业务事实的时间；写入通过成员审计触发器记录中文迁移原因，并在事务内 fail-closed 断言不存在剩余缺口。
11. `20260831234821_fix_member_readonly_authorization_lock.sql`：修复已批准玩家读取资料时的只读事务兼容性；把授权辅助函数的 `FOR KEY SHARE` 改为与 `ensure_my_member_record`、匿名化流程共用同一用户键的 shared advisory transaction lock。并发读取可以共享锁，匿名化/建档写入仍使用独占锁串行，且锁后重新查询 active、未匿名化主档。
12. `20260902073905_archive_historical_member_records.sql`：为成员主档增加 `record_scope=current|historical`。将未绑定的 `legacy/import` 外壳归档为“旧记录”，保留历史外键、来源与审计，但撤销活动角色，禁止登录身份绑定及后续重复候选；异常身份数据会令迁移 fail-closed。当前成员目录、常规匹配候选、黑名单、剧本授权及新导入的既有成员匹配只使用当前记录；导入流程仍可为尚未注册者建立本轮专用历史外壳。
13. `20260903062011_content_management_v2_expand.sql`：内容管理 V2 的兼容扩展阶段，建立官网与 Player 独立可见性、栏目开关、归档、到期授权、受保护剧本内容及媒体策略，并保留旧字段同步供应用分阶段发布。
14. `20260903062012_content_management_v2_contract.sql`：内容管理 V2 的收口阶段；仅在兼容应用验收后执行。清空并封锁旧敏感剧本字段、私有化完整剧本 Storage、收紧列级 ACL/RLS、冻结归档内容，并为永久删除建立可恢复的媒体清理 outbox。
15. `20260903094017_fix_admin_delete_admin_user_content_v2_audit_reason.sql`：修复成员主档管理员删除 RPC 与 Content V2 审计触发器的兼容性；在原有超级管理员、理由、并发锁、自删和最后一名超级管理员保护全部通过后，将同一理由设为事务级 Content V2 审计上下文，再执行会触发 `player_activity_settings.updated_by ON DELETE SET NULL` 的删除。RPC 签名与最小 ACL 不变。
16. `20260903104500_content_media_direct_upload_limits.sql`：在确认 Contract 已完成后，为浏览器签名直传设置 Storage 端硬限制；剧本封面最大 5MiB、大型活动图片最大 8MiB，且仅允许 JPEG、PNG、WebP。匿名及已登录客户端对两个公开媒体桶的普通写入由 restrictive policy 拒绝，应用仍须在 finalize 阶段复验实际大小、MIME、扩展名与文件魔数。
17. `20260907194820_player_profile_consistency.sql`：补充资料通过 `save_my_supplementary(jsonb)` 原子保存语言和兴趣两张表，保持 `auth.uid()` 本人及已批准玩家门禁；可选学校不再阻止基本资料完成，未回答的接纳偏好保留 `NULL`，新注册玩家首次批准前必须已提交完整必填资料。既有 `complete` 档案的重新审批保留兼容路径。
18. `20260907200452_preserve_personality_score_insert_defaults.sql`：恢复性格自评三个 `NOT NULL` 分数列的默认值 `3`，保持后台插入占位记录的既有契约；玩家界面根据是否存在实际自评回答识别占位记录，不改写历史分数。第 17 条曾暂设这些默认值为 `NULL`，因此第 17–19 条是一次不可拆开的发布批次，不能在第 17 条完成后开放业务写入。
19. `20260907203032_reject_blank_personality_completion.sql`：用新的前向迁移修正资料摘要中五个性格单选字段的完成判断；空字符串和仅空格的历史回答均为未填写。保留原摘要结构、授权辅助函数和权限，不改写已经应用的第 17、18 条或任何历史回答。

20. `20260929120921_matching_content_editor.sql`：匹配管理内容配置、固定时间报名与公告；保留旧轮次默认用途、严格截止与会员权限，并保护题目结构及匿名化清理。独立增量发布与本地 PostgreSQL 验证见 [匹配内容发布说明](matching-content-release.md)。

21. `20260929123603_simplify_ideal_group_size.sql`：仅为补充资料保存校验增加“4-10人”，继续接受原有的人数答案，不改写历史记录或权限。先单独应用此迁移，再部署五个人数选项的界面。

22. `20260929142902_round_submission_notifications.sql`：首次本人提交报名或匹配问卷时，在同一事务中生成一条双语站内通知；更新、重试、为他人导入和既有记录不重复通知。通知新增 `round_id` 关联和唯一索引，客户端仍没有通知写权限。先应用迁移再部署通知读取及永久参与记录入口；通知保留现有 90 天有效期，参与记录独立保留。

23. `20260929153531_registration_cancellation.sql`：增加保留原答案的 `cancelled_at`，只允许普通活动报名取消；现有本人权限、窗口与审计触发器保持有效。普通管理员的成员 360 裁剪视图增加取消时间。

24. `20260929153645_registration_operation.sql`：本人报名 create/update/rejoin/cancel 使用显式操作和原 `updated_at` 比对，旧页面不能覆盖已取消或重新报名的状态；RPC 使用调用者权限，写入触发器锁住轮次并重新检查实际截止时间。第 23、24 条先按顺序应用，再部署取消按钮；不补发通知、不删除历史报名。

25. `20261002151147_member_directory_filters.sql`：新增只读成员目录查询，提供学校多选、名称归一、学校人数与组内排序；查询后分页，会员编号仍仅超级管理员可见。仅新增函数，不修改成员资料，保留原 RPC 供旧页面使用。新 RPC 沿用目录的管理员校验、敏感字段裁剪和固定 search_path；Security Advisor 对 authenticated 可执行的 SECURITY DEFINER 提示为这一管理员 API 的预期项，普通登录用户仍被函数内权限检查拒绝。先应用这一条增量迁移，再部署新表头。隔离数据库验证：`PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node supabase/audits/member-directory-pglite.mjs`。

26. `20261002153140_community_comment_likes.sql`：树洞/相册评论与回复点赞、独立计数和版本、本人原子状态读取、同一评论一条匿名聚合通知；接入内容隐藏/删除和账号匿名化清理。先应用这一条迁移，再部署评论按钮，执行 `supabase/audits/community-comment-likes-pglite.mjs`；发布及验收见 `docs/engineering/community-comment-likes-release.md`。

27. `20261002162521_official_nickname_exemptions.sql`：仅允许已验证登录邮箱为 `zhuxishe@gmail.com`、`tsyronjp@gmail.com`、`tokyojht4@gmail.com` 的账号使用保留昵称；按成员实际绑定的 Auth 账号判断，保留长度、唯一性与原有会员权限。先应用这一条迁移，再部署个人资料和社区资料的同步校验；隔离数据库验证使用 `supabase/audits/official-nickname-pglite.mjs`，不改写现有昵称。

28. `20261002165912_round_peer_reviews.sql`：独立的单轮次互评、举报、到场名单和私有审计；评分与旧合拍指标、旧互评表及匹配算法隔离。依赖现有成员主档、轮次用途与报名取消字段，保留原生命周期预检实现并追加新业务计数，匿名化时清理新增自由文本。先在隔离数据库运行 `supabase/audits/round-peer-reviews-pglite.mjs`，迁移后使用只读 `supabase/audits/round-peer-reviews-postflight.sql` 核对 RPC、权限、唯一键和生命周期触发器；本条为 forward-only，已登记后不得重放。
29. `20261003042356_peer_review_history_and_pending_report_edits.sql`：已提交活动不再重复提醒；历史对象的姓名和操作权限独立于搜索分页；待处理举报支持保留审计的正文与类型修改。复用私有表，保留原提交/补充接口及生命周期清理。先运行同一 PGlite 隔离检查；只在确认依赖后追加此迁移，postflight 核对新增 RPC 的执行权限，勿重放旧迁移。

30. `20261006111856_member_number_allocation.sql`：后台按 DOCX 常量预留 000–247，首次非空姓名登记事务预占会员编号，首次审批复用结果；持久 sequence 和现有审计记录保护并发、人工改号及注销后不复用。只校正当前成员，历史/临时导入档案不转换、不新建账号或表。迁移前保存编号快照并检查名单占用，数据库先于应用发布。验证与上线步骤见 `docs/engineering/member-number-allocation.md`。

31. `20261006123243_admin_member_overview.sql`：只读的后台男女统计与老用户名单状态，复用第 30 条的预留名单；个人编号和登录时间保留超级管理员权限，不修改任何成员或编号数据。验证与上线步骤见 `docs/engineering/admin-member-overview.md`。

任何一步失败都必须停止；保存完整错误与已应用版本，不得在同一目标上反复重放大迁移。修正应使用新的、可审计的 forward migration。

在迁移历史正常、按文件名执行的全新环境中，第 7–12 条在六条核心成员迁移之后运行并作为终态断言/归一化。Production 的历史已发生分叉，发布时必须在隔离 workdir 中先只放入 `20260809094500` 与第 7 条并执行、验证，再加入六条核心成员迁移，最后分别加入第 8–12 条；禁止从主工作区直接运行 `db push --include-all`。

## 玩家资料一致性增量发布（2026-09-08）

本节适用于已完成上述成员主档及 Content V2 基线的目标环境，只新增第 17、18、19 条；下文保留的历史分叉校准与首次 Production 发布指南不应在已完成基线的环境中重放。隔离 Preview 已应用第 17、18 条的情况下，仅追加第 19 条，不修改或重新执行已登记的迁移。

1. 固定本次代码与三条迁移的文件内容，核对隔离 Preview 与 Production project ref、迁移历史和实际 catalog。Production 本次三条必须在同一事务中按第 17 → 18 → 19 条应用；使用同一连接的 `BEGIN` / `COMMIT` 事务边界，任一语句失败必须整体 `ROLLBACK`。不能用三个自动提交的迁移调用代替此事务；分数列默认值暂为 `NULL` 的中间状态必须对业务连接不可见，不得在此状态开放后台写入。
2. 在隔离 Preview 验证最终数据库状态，随后运行 `supabase/audits/player_profile_consistency_smoke.sql`。该脚本在一个事务中建立临时 Auth/成员、填写四步、拒绝草稿批准、检验已提交本人只读和批准后补充资料保存；逐个将五个性格单选回答替换为空字符串和仅空格，验证均不会标记完成，并检查恢复真实回答后完成状态恢复；还刻意令第二张表写入失败，验证第一张表一并回滚，并检查跨用户读取、匿名 RPC 与私有触发器权限。脚本成功输出 `PASS` 后也必须以 `ROLLBACK` 结束，所有测试成员、回答及失败注入触发器均不保留。若中途失败，显式回滚该会话；这个脚本回滚测试数据，不撤销已应用的迁移。
3. 完成对应代码的单元测试、类型检查、lint、构建和隔离 Preview 浏览器验收。覆盖未提交草稿、pending/rejected 本人资料回看、已批准玩家完整资料显示、补充资料/自评/测评保存，以及 `/admin` 待审队列和 `/admin/members` 同一成员记录。
4. 在本轮已授权的 Production 发布窗口，保留可验证恢复点并暂停受影响写入，按第 1 步事务化应用这三条迁移。提交后核对三个版本与函数/触发器终态：三个性格分数列仍为 `NOT NULL DEFAULT 3`，两个接纳偏好默认 `NULL`，五个性格单选字段的完成条件均拒绝空白字符串，补充 RPC 的权限与本人授权、首次批准门禁均符合 Preview 证据。不在 Production 运行上述写入 fixture 脚本。
5. 数据库终态确认后再 push 并部署同一份已验收代码；新应用依赖 `save_my_supplementary`，不能在 RPC 尚未存在时先上线。Vercel `Ready` 后完成真实只读页面/RPC、目录对应关系与准确 deployment 日志核对，再恢复写入。失败时遵守下文回滚边界，不以回退应用替代数据库恢复或前向修复。

## Production 只读对账（2026-08-31）

本节来自 Supabase CLI 2.116.0 的 `migration list`、隔离目录 `migration fetch` 以及包裹在 `REPEATABLE READ + READ ONLY` 单一快照中的实际 catalog/聚合数据查询。完整可重复查询见 `supabase/audits/user_member_master_production_reconciliation.sql`。本轮未对 Production 执行 SQL 写入、migration repair 或 push。

### 历史映射

- 当前仓库共有 145 条 migration：原 `main` 的 50 条、成员主档及其发布/兼容修复共 13 条、内容管理 V2 的 Expand/Contract 两条、媒体签名直传限制一条，以及本次玩家资料一致性、性格分数默认值兼容和空白回答完成判断修复三条，以及匹配管理内容编辑一条、理想活动人数选项兼容一条、报名与匹配提交通知一条、报名取消状态与自助操作两条，以及成员目录筛选排序一条、社区评论点赞一条、官方账号保留昵称豁免一条、独立活动互评采集一条、活动互评历史操作与举报修订一条，以及会员编号分配一条、后台成员只读统计一条、面试前生日及兼容一条、现有玩家生日补填通知一条，以及相册和头像私密临时直传一条，以及匹配管理活动安全删除一条、删除审计与垃圾箱一条、固定活动时间与互评名册补报名一条、管理员补录恢复已取消报名一条、报名自动纳入互评名册一条，以及限定两账号的249/250编号交换一条，以及姓名空格匹配和有限编号回收一条，以及通用问卷模板及不可变答卷版本一条（`20261021110438_questionnaire_templates_versions.sql`，发布流程见 [通用问卷管理](questionnaire-templates.md)），以及补充资料与性格自评当前答卷刷新兼容一条（`20261022161420_questionnaire_profile_snapshot_refresh.sql`，仅替换读取函数，不重置问卷模板或历史答卷），以及匹配报名资料完成检查一条（`20261022162627_matching_profile_readiness.sql`），以及待处理申请忽略与恢复一条（`20261022171533_pending_application_ignore.sql`，发布流程见 [申请队列忽略](pending-application-ignore.md)），以及匹配轮次答卷原子版本校验一条（`20261022175617_matching_survey_submission_concurrency.sql`），以及匹配答卷实现函数独立非公开 schema 隔离一条（`20261022180705_isolate_matching_submission_guard.sql`），以及匹配结果原子发布、撤回、版本通知和同轮唯一有效分配一条（`20261022183350_matching_publication_delivery.sql`，发布流程见 [匹配结果发布](matching-publication-delivery.md)）。另含匹配候选资格与批次不可变输入快照一条（`20261023054728_matching_run_input_snapshot.sql`，保留完整报名大池）。另含成员综合评分与管理员评分列权限保护两条（`20261023080436_member_composite_scores.sql`、`20261023080507_protect_admin_assessment_score_columns.sql`，一次性导入流程见[综合评分导入](member-composite-score-import.md)）。另含单一多人池算法版本兼容一条（`20261023081549_matching_single_pool_algorithm_v2.sql`，只扩展输入封存版本白名单，见[单一多人池算法](matching-single-pool-algorithm.md)）。另含运行编号、批次记录与失败恢复一条（`20261023112514_matching_run_lifecycle.sql`，见[匹配运行恢复](matching-run-lifecycle.md)）。另含 Excel 追加更新、同轮临时身份与原子导入回执一条（`20261023143833_matching_excel_atomic_import.sql`，见[匹配 Excel 导入](matching-excel-import.md)）。另含100分评分、已发布人格权重与活动互评快照一条（`20261023155710_matching_scoring_v3_snapshot.sql`，见[第4批评分与反馈](matching-scoring-v3.md)）。另含取消申请发布版本隔离一条（`20261023173445_matching_cancellation_publication_boundary.sql`）与资格人数及可信未匹配诊断一条（`20261023173550_matching_run_eligibility_diagnostics.sql`），见[第5批第一阶段](matching-phase5-stage1.md)。另含人工配对、取消池和恢复结果的统一资格、硬约束、评分及原子调整记录一条（`20261023180532_matching_adjustment_unified_rules.sql`），见[第5批第二阶段](matching-phase5-stage2.md)。另含最终发布前当前资格、硬约束及原推荐时间复核一条（`20261024091455_matching_publication_final_preflight.sql`），见[最终发布复核](matching-publication-preflight.md)。另含轮次报名人数上限一条（`20261202133407_round_registration_capacity.sql`），以及后台代取消、恢复报名与玩家明确重新报名一条（`20261202152812_admin_round_registration_lifecycle.sql`）。另含合拍分数名单表头排序与时间筛选一条（`20261207072730_peer_score_directory_column_controls.sql`）。另含大型活动选填活动负责人一条（`20261207102125_large_activity_organizer_name.sql`）。另含成员审核一期三条增量，见[发布与验证](member-review-phase1.md)。全新隔离 Preview 必须按依赖顺序登记全部 145 条；Contract 只能在兼容应用验收通过后执行，随后依次应用第 15、16 条，最后按上述增量发布要求应用第 17、18、19 条，再按独立发布说明应用第 20 条，随后应用第 21、22 条，最后应用第 23、24、25、26、27、28、29、30、31、32 条，再按[匹配批次输入快照](matching-run-input-snapshot.md)应用 `20261023054728_matching_run_input_snapshot.sql`。
- Production 远端登记 45 条：34 条 `202604*`、10 条 `202607*` 和 `20260806140912`。仓库的 `001`–`038`、`20260809094500`、六条成员迁移和新基线前向迁移均未以本地版本登记在 Production。
- 34 条 April 历史中，27 条去注释/空白后与本地对应 SQL 一致；`015`–`017` 只多幂等包装；远端 `022` 加后续独立 session policy 修复后等价于当前本地 `022`。
- 远端 `008` 历史曾把 `social_goal_secondary` 转为 `text[]`，但实际 Production catalog 已是 nullable `text`、默认 `NULL`，与代码和 Preview 类型一致。远端 `011` 没有本地的姓名回填，但 Production 8 条面试记录均已填充且与当前管理员名称一致。
- 本地 `009`、`036`–`038` 的实际 schema 效果均存在；唯一缺失的旧编号迁移效果是 `035` 的 `match_round_submissions.import_metadata`。因此不能重放旧迁移，也不能把缺失列用 repair 伪装成已应用，必须使用 `20260830213104` 前向补齐。
- 五条已登记的 202607 迁移在远端历史表中没有保存 SQL statements，`migration fetch` 只能生成空语句文件；历史版本本身不能替代 actual catalog 核对。

### 当前 Production 数据与权限基线

- Auth 33、members 39（已绑定 16、账号外 23）、identity 38、legacy 119；有 17 个 Auth 账号尚无 member，1 个 member 缺 identity。
- 119 条 legacy 均未认领；主迁移会为其逐条创建账号外 canonical 外壳，同时为 17 个未建档 Auth 创建登录主档。若事务成功，members 预计由 39 增至 175。不会按姓名或邮箱自动合并。
- 现有 member/auth 规范化邮箱重复组均为 0，未绑定 member/Auth 邮箱候选为 0，无效成员引用为 0，自评为 0。17 条 legacy 与既有 identity 存在“姓名+学校”人工重复候选，电话+姓名重复候选对为 0；这些只进入候选队列。
- 问卷答案共 5 条：1 条已是 JSON array，4 条均为可安全转换的 JSON-stringified array；畸形 JSON 和不可转换值均为 0。
- 管理员 9 条，其中 admin 6、super_admin 3，已绑定 8、已绑定 super_admin 3。既有 profile audit 6 条，member/action 均非空，动作类型为现有允许值。
- 六条成员迁移及其保留触发器链依赖的 46 个既有 relation、10 个既有 routine、7 条 trigger→function 绑定与启用状态、11 个 `ON CONFLICT` 唯一仲裁键、`members(member_number)` 并发唯一键，以及 `private.member_profile_audit_log.id` 的 identity/唯一键/sequence 绑定均已通过 Production 只读 catalog 核对；trigger 的精确 timing/events/`UPDATE OF` 列范围仍由基线迁移在写入前 fail-closed 复核。但 8 个成员生命周期字段、13 个 `audit_reason` 字段、6 张新增私有状态/审计表及 28 个新 RPC 确实尚不存在，不能把问题解释为“仅历史表未登记”。
- Production 仍保留 Community Storage 的 authenticated permissive INSERT/UPDATE/DELETE 策略，route-only 三条 restrictive 策略尚不存在；必须先应用 `20260809094500`。

### 历史校准边界

- 禁止重放 `001`–`038`：其中大量 `CREATE TABLE/POLICY/TRIGGER/INDEX` 非幂等，且部分历史 SQL 与 actual catalog 的最终状态不同。
- 禁止把 `001`–`038` 整批 `migration repair --status applied`，也禁止把 34 条远端 April 版本标记为 reverted。CLI 只比较 version，不比较 SQL 内容哈希。
- Production 发布必须在临时隔离 workdir 重新 fetch 45 条远端历史，以它们作为已登记基线；随后只加入明确的 forward 文件。任何 `db push --dry-run --include-all` 必须只显示本节批准的前向版本，否则中止。
- 仓库 numeric migration 与 Production timestamp 历史的长期归一化是独立维护任务；不得在发布窗口中通过删除历史、改名或批量 repair 顺手处理。

## 隔离 Preview 发布门禁

只有以下步骤全部通过，才可申请 Production 数据库变更或合并 `main`：

1. 固定待发布 commit SHA，确认工作区差异与预期一致，并建立独立 Supabase Preview branch/项目或等价的可恢复数据库快照。
2. 按上一节核对 `<PREVIEW_PROJECT_REF>`、Vercel Preview 环境与最终 Preview URL；确认与 `<PRODUCTION_PROJECT_REF>` 不同。
3. 在任何迁移前运行 `supabase/audits/user_member_master_preflight.sql`，保存带时间、commit SHA 和 Preview ref 的完整结果。
4. 人工确认 Auth 数量、成员数量、旧成员数量、重复候选、无效引用和现有 ACL；脚本不会按姓名、邮箱或昵称自动合并。存在未解释异常时停止。
5. 按“本分支成员迁移顺序”只应用尚未登记的迁移，并再次核对完整目标包含上述 22 个版本、仓库与全新隔离 Preview 合计 72 个版本。已有 Preview 仅应用尚缺版本；第 17、18、19 条按“玩家资料一致性增量发布”处理，并运行其回滚式 smoke。版本登记只证明 migration version 存在，不证明后来修改过的同版本 SQL 已执行；是否允许重放必须遵守下述边界。

   **同版本重放边界：** `migration repair` 不是通用的 SQL 重跑工具。本轮仅允许在可丢弃的隔离 Preview 中，把已经逐条确认可幂等重放、且后来增强了持久效果或终态断言的 `20260830213104` 与 `20260830214322` 标记为 reverted，再按依赖顺序重放并保存 `dry-run`、push、history 与 postflight 证据。`20260809094500` 和六条成员迁移后来新增的 `BEGIN`、`SET LOCAL lock_timeout`、`SET LOCAL statement_timeout` 只约束未来执行，不改变已落库终态，不得仅为这些执行时保护在现有 Preview 重放。若已登记的大迁移发生任何持久 DDL、DML、权限或函数逻辑变化，必须改用全新可丢弃数据库从头验证，或新增可审计的 forward migration；禁止在已有 Preview 通过 repair 重跑大迁移。
6. 运行 `supabase/audits/user_member_master_postflight.sql` 并保存完整结果，确认：
   - `auth_without_member_or_tombstone = 0`
   - 没有非法状态组合
   - 所有 `legacy/import` 外壳均为 `historical`，不含登录身份、邮箱或活动角色；所有当前记录均不使用旧来源
   - 没有重复活动角色
   - 每行旧成员均有有效 canonical 对应，且没有迁移产生的孤立 legacy shell
   - 没有无效重复候选处置、audit subject FK 或缺失的 append-only trigger
   - audit actor role 快照完整，匿名化主档案在普通业务表中没有残留 PII
   - 12 类成员关联运营表均存在瞬时 reason guard 与相关记录审计 trigger
   - 无成员主体的实际业务变更进入 subjectless append-only 审计，存在成员主体时不会重复记录
   - legacy 只允许 super_admin 通过 reason-bearing RPC 编辑业务字段，authenticated 不能直写，任何角色都不能直接 DELETE
   - Staff 基表不向 anon/authenticated 暴露 `member_id`，公开安全视图仍可读取
   - 管理员管理 RPC、append-only 管理审计与“最后一位已绑定超级管理员”锁内保护均存在
   - RPC EXECUTE、表级 GRANT 与 RLS policy 符合权限矩阵

   所有 `invalid_count` 必须为 `0`；其他统计必须与 preflight 的预期变化相符。另需显式核对 `scripts`、`match_results`、`match_rounds`、`match_sessions`、`member_dynamic_stats`、`member_notes`、`mutual_reviews`、`activity_records`、`pair_relationships`、`match_round_submissions`、`player_feedback`、`script_play_records`、`unmatched_diagnostics`、`personality_quiz_config` 的 `has_table_privilege`、RLS 开关与预期 policy。
7. 从该 Preview project ref 重新生成 `src/types/database.types.ts`，与仓库版本比较；任何类型漂移必须解释并纳入同一 commit，不能从另一个项目生成类型。
8. 执行单元测试、类型检查、lint、生产构建和 `git diff --check`；随后在隔离数据上完成下列真实角色矩阵与 E2E，不能以静态 SQL 字符串测试代替：
   - `anon`：不能读取成员、legacy、审计或后台业务表，也不能调用受保护 RPC。
   - 普通 `authenticated` 用户：只能访问和修改自己的允许数据；首次登录幂等建档、分步草稿、提交与失败恢复均正常。
   - `admin`：可完成日常编辑并写入理由/审计，但不能查看或修改高风险字段、恢复历史、揭示匿名作者或执行生命周期高危操作。
   - `super_admin`：允许的覆盖、恢复、账号状态、重复候选与 legacy 流程均要求理由并产生字段级 before/after；不可变 ID/FK/技术时间仍不能覆盖。
   - 对允许与拒绝路径都检查浏览器结果、RPC/HTTP 状态、数据库最终行和审计事件；匿名化、硬删除、Auth 删除等破坏性用例只能使用可丢弃 Preview fixture。
9. 从固定 commit 生成 Vercel Preview，确认 deployment 为 `Preview` 且最终 URL 未跳回 Production。至少验收 `/app` 首次建档/资料提交、`/admin/members` 目录与超过 500 行搜索、Member 360/编辑/审计、`/admin/scripts`、`/admin/matching/cancellations` 及受影响的匹配/Staff/反馈流程。
10. 以验收开始时间和准确 deployment ID 过滤 Vercel 日志；上述路径的测试窗口内必须没有新的 `error`，也不得出现 Next 错误页、`42501`、`PGRST`、500、未处理异常或错误项目请求。同步检查 Supabase API/Auth/Postgres 日志中的异常拒绝和意外放行。
11. 归档发布证据包：两个 project ref、commit/deployment、迁移历史、preflight/postflight、类型差异、角色矩阵、E2E 结果和日志扫描。任一项缺失或失败均保持 No-Go。

## Production 两阶段发布顺序

前提是隔离 Preview 全绿，并分别获得 Production 数据库变更和 `main` 合并授权。Production 发布期间不得把数据库迁移与代码部署视为一个自动回滚事务。

### 阶段 0：备份与写冻结

1. 固定与 Preview 完全相同的 commit SHA 和迁移集合，记录当前 Production Vercel deployment 作为应用回退点。
2. 确认 `<PRODUCTION_PROJECT_REF>` 与 Vercel Production 环境一致；再次运行 Production preflight，若数据分布或 ACL 与 Preview 假设不符则中止。
3. 创建可验证的 Supabase 全库备份/快照或确认 PITR 恢复点，记录恢复时间点、`auth`/`public`/`private`/`storage` metadata 的覆盖范围和负责人；没有可验证恢复点不得继续。
4. 开启维护窗口并冻结受本迁移影响的写入：新用户建档、资料/问卷、成员与管理员编辑、导入、匹配、取消、Staff、反馈、LINE 绑定及写入相关定时任务。排空或中止会长时间持有相关 relation 锁的读事务并检查 blocking/long-running query；先行 Storage 与 10 条功能迁移均设 `lock_timeout = 5s`，单语句上限按规模为 60 秒至 15 分钟。超时必须整事务停止并调查，不能盲目重试。记录冻结前关键行数和迁移历史。

### 阶段 1：Production 数据库

1. 在临时隔离 workdir 重新 fetch Production 的 45 条远端历史；加入 `20260809094500_community_storage_route_only_writes.sql` 和 `20260830213104_production_baseline_reconciliation.sql`，干跑必须只列出这两条前向版本。
2. 在保持写冻结的情况下先应用 Storage 收紧，再应用 Production 基线前向迁移；运行 `user_member_master_production_reconciliation.sql`，确认 `import_metadata` 已存在、Storage 三条 restrictive policy 生效且所有基线断言通过。
3. 将六条成员迁移加入同一隔离 workdir，使用 `--include-all` 干跑确认只列出六条且顺序正确；随后逐条应用。每一步失败立即停止，不得继续合并 `main`。
4. 加入并单独应用 `20260830214322_complete_release_dependency_and_staff_view_security.sql`；确认 46 relation、10 routine、7 条 trigger、12 个唯一不变量、审计 identity/sequence、Storage 精确谓词、管理员绑定唯一索引与 `security_invoker` 公开视图断言全部通过。
5. 加入并单独应用 `20260831160822_normalize_legacy_service_role_acl.sql`；确认 `service_role` 对 `legacy_members` 只有 `SELECT/INSERT/UPDATE`，没有任何删除或结构级权限，并重新运行 Supabase Security Advisor。
6. 加入并单独应用 `20260831164143_backfill_missing_member_submission_timestamps.sql`；确认历史已提交/完成资料不再缺少 `submitted_at`，且审计记录保留迁移原因。
7. 加入并单独应用 `20260831234821_fix_member_readonly_authorization_lock.sql`；在 `READ ONLY` 事务中确认 shared advisory lock 可用，并以已批准玩家登录态重试 `/app`，不得再出现 SQLSTATE `25006`。
8. 运行并保存 Production postflight、14 张 Data API 表的显式 ACL/RLS 检查和关键只读查询；所有门禁通过后才进入阶段 2。
9. 在旧 Production 应用仍在线时完成只读兼容性烟雾测试。若旧应用因新权限边界无法安全读取，保持维护页/写冻结并立即进入已批准的阶段 2，不能在半迁移状态开放写入。

### 阶段 2：Production 应用

1. 将已在 Preview 验证的准确 commit 合并并推送到 `main`，等待对应 Vercel Production deployment 达到 `Ready`；不得改用未验收的重建提交或不同数据库配置。
2. 在专用测试账号/可恢复 fixture 上完成登录、成员目录/360、一次日常编辑与审计、剧本、取消申请和玩家流程烟雾测试；不得对真实成员执行匿名化、硬删除或 Auth 删除。
3. 按准确 Production deployment ID 扫描发布后的 Vercel error 日志，并复查 Supabase API/Auth/Postgres 日志、关键行数和审计事件。没有新错误且数据一致后，才解除写冻结。
4. 解除冻结后继续观察约定窗口；发现权限、回填、认证或审计异常时立即重新冻结写入并进入回滚/forward-fix 决策。

## 回滚边界

- Vercel 回滚或回退 Git commit 只会恢复应用代码，不会撤销 Supabase schema、回填行、ACL/RLS、审计事件或迁移历史。回退前必须确认旧应用与已迁移数据库兼容。
- 本迁移会创建 canonical 成员/角色/重复候选与审计记录，设置约束，并改写权限策略；禁止用手工 `DELETE`、反向 DDL 或删除审计记录充当回滚。
- 数据库级回滚只能使用发布前已验证的完整备份/PITR。它会丢弃恢复点之后的数据库写入，因此只能在写冻结未解除、影响范围已确认且获得单独授权时执行。
- 一旦解除写冻结或产生需要保留的新业务数据，默认采用新的 forward migration 与人工对账，不能盲目恢复整库。
- 不得假设数据库恢复能安全反转所有 Supabase Auth ban/delete 与 session 状态；即使备份覆盖 `auth` schema，既有 JWT、LINE 外部绑定、Storage 实体对象/清理队列、Vercel 环境和其他外部副作用仍须按审计记录单独核对和补偿。
- 若阶段 1 通过而阶段 2 失败，优先保持写冻结并部署兼容修复或经验证的兼容旧版本；只有满足完整恢复条件时才回滚数据库。

## 必测正负向用例

- 新 Auth 用户第一次登录后立即出现在后台，刷新和重复回调不会生成第二行。
- 普通用户不能直接插入 `approved` 成员、修改其他成员、调用 admin RPC 或读取私有表。
- 分步草稿刷新后可续填；最后提交缺字段时不会进入 submitted/pending 完成态。
- 目录在超过 500 行时仍能搜索最旧记录，并返回准确总数。
- 普通管理员可做日常修改但不能改高危字段、恢复历史或揭示匿名身份。
- 超级管理员的覆盖、停用、匿名化和恢复均要求理由并生成字段级 before/after 审计。
- 超级管理员可编辑 legacy 业务原始字段，但不能覆盖 ID/FK/操作者/技术时间；普通 admin 和普通 authenticated 直写必须失败。
- 普通 360° 页面不会显示或统计匿名帖子、匿名评论与其真实作者映射。
- 匿名作者揭示必须用 super_admin 的 authenticated session，绑定同一条有效 pending/in_review 举报及理由；service role 不能执行揭示 RPC。
- 普通 admin 的会员编号、Auth 身份、外部绑定、quiz answers、roles、重复候选及高风险 audit 值必须在数据库响应层裁剪，而不只是隐藏 UI。
- 普通 admin 的轮次提交详情不得包含 availability、message、偏好、兴趣标签或 social style；后台原始问卷新增、更新与删除均应被数据库拒绝。
- 玩家直接调用数据库时，只能在 open 且未过期的轮次 INSERT/UPDATE 自己的问卷；closed/matched/过期写入、DELETE、改成员/轮次/导入元数据/技术字段必须失败。兼具 admin 与 member 身份的账号仍可走相同玩家自助路径。
- 匿名化后，admin 与 super_admin 的正常 audit RPC 均不能重新返回已清除的旧 PII，且历史事件不可恢复。
- 生命周期预检列出 FK、UUID 数组、社区历史和 Auth 账号影响，禁止留下孤儿引用。
- 管理员执行锁定、拆分、恢复、手动配对、再匹配、发布、撤回、取消审批和黑名单增删时，缺失或过短理由必须被 UI 与数据库同时拒绝。
- 普通玩家提交互评、请求取消等既有流程在收紧运营审计后仍可成功；service-role 后端流程不得因缺少真人理由而中断，并应产生 system 来源审计。
- Excel 导入分别模拟 create、delete、restore 与补偿失败；审计元数据不得含姓名、文件名或任意自由文本。
- 并发执行两个超级管理员的降级/删除请求，最多一个可成功，系统始终至少保留一位已绑定超级管理员；三个管理动作均留下真实 actor、before/after 与 reason。
- anon/authenticated 对 `staff_profiles` 做 `select *` 或读取 `member_id` / `audit_reason` 必须失败；两者从 `published_staff_profiles` 只能读取已发布安全字段，service role 仍可管理基表。当前没有公开 route 消费该视图，未来挂载 `StaffSection` 时必须另做公开页面 E2E。
- 分别创建未绑定 Staff、空成员活动和尚无结果的匹配会话，确认各自只产生一条 subjectless 紧凑审计；为同类记录补上成员主体后，确认只产生 member audit 而不重复写 subjectless。

## 当前验证边界

- 本地 TypeScript、Vitest、静态 SQL 契约、lint 和 build 通过，只证明代码与迁移文本的静态一致性；它们不是数据库执行、数据回填或权限安全证明。
- 2026-08-31 已从 Vercel Preview branch override 确认隔离 Preview project ref 为 `ijddkjejgkseujqrrndh`，与 Production ref 不同。迁移前只读基线为 Auth 3、members 3、linked 3、accountless 0、legacy 0、无效引用 0、重复成员邮箱组 0；其中 2 个测试成员缺少 identity，可由首次管理员编辑流程补建。
- 同日已在该隔离 Preview 执行 `20260830195942_explicit_data_api_acl_for_admin_surfaces.sql`；迁移自身的 14 表 RLS、27 条 policy、PUBLIC 清零和精确 ACL 断言通过。`/admin/scripts`、`/admin/matching/cancellations`、`/admin/members` 及实际 Preview 成员 360 均可加载，原 `42501` 页面错误已消失。
- 该 Preview 原为“schema 已存在、迁移历史全为空”的测试库。核验主档效果与 ACL 后，已使用 Supabase 官方 `migration repair --status applied` 对齐当时全部 56 个版本；新增的 forward migration 均由官方 `db push` 单独应用。最终增强依赖断言后，仅将确认幂等的 `20260830213104`、`20260830214322` 标记为 reverted 并按 dry-run 显示的精确两条顺序重放；46 relation、10 routine、7 trigger、12 unique invariant 与审计 identity/sequence 断言均在真实 Preview catalog 通过。2026-09-01 又分别通过官方 `db push` 单独应用 `20260831160822` ACL forward migration、`20260831164143` 历史提交时间修复和 `20260831234821` 只读授权锁热修复；当前 61 个 local/remote 版本一一对应，`db push --dry-run --include-all` 返回 up to date。只读授权函数探针与正式 postflight 均通过，后者返回 `PASS`（7 条成员迁移、34 RPC、14 ACL 表、27 policy），且 `legacy_members` 对 authenticated 无写权限、service role 仅有 `SELECT/INSERT/UPDATE`，没有手工写入迁移历史表。
- 从 project ref `ijddkjejgkseujqrrndh` 只读重新生成 public schema 类型后的 SHA-256 与 `src/types/database.types.ts` 完全一致（`47166175ad6a0bf5d2b2c881c6ba2f1713a027d2cbe297dbd68db38f19366725`）。Production 类型是该契约的历史扩展：只多出 `legacy_member_sources` 和 `legacy_members` 的历史字段，并把 `member_no` 标记为 nullable；实际 119 条 legacy 中 23 条为空，后台统一通过空值安全的 `recordString` 展示/编辑，不能为追求类型哈希一致而删除历史列、来源表或伪造编号。
- 使用公开 publishable key 与隔离测试账号完成了只读角色探针：在本次 ACL 表中 anon 只能读取 `scripts`，读取 `match_results`/`members` 分别返回 401；普通 admin 可读取剧本、匹配、统计、备注和问卷配置，但直接读取 `player_feedback`/`unmatched_diagnostics` 返回 403；玩家只能看到自己的 1 条成员主档，并且同样不能直接读取反馈或诊断表。
- 最终 Staff 安全迁移重放后，匿名 Data API 读取 `published_staff_profiles` 返回 200；直接 `select *` 或读取基表 `member_id` / `audit_reason` 均返回 401 + PostgreSQL `42501`。当前 Preview 的 Staff 基表和安全视图均为 0 行，因此“未发布记录不泄露”由精确 RLS/列授权/`security_invoker` 迁移断言保证，尚未用写入测试 fixture 做动态行级证明。最终 Production Supabase Advisor 的 error 级检查为 0；当前 CLI 全级别汇总仍有 Production 217 warning/103 info、Preview 99 warning/131 info。没有迁移前 Production advisor 快照，不能把每一条都断言为存量；本功能 34 个 RPC 和 14 表 ACL/RLS 精确矩阵已由 fail-closed postflight 通过，其余提示作为独立技术债审查，不在发布窗口顺手扩范围。
- 超级管理员在测试成员上把姓名从 `Preview Player` 改为临时验收值，UI 生成第 4 条永久审计并显示原因、完整修改前/修改后；随后通过 `admin_restore_member_event` 恢复原名，审计总数变为 5。普通管理员在 360 页只能看到裁剪后的登录、问卷、角色、legacy、原始提交和审计字段。
- 上一轮 commit `0fb4d5d` 的 Vercel Preview deployment `BHyeVLSL92STm8F113MVD8ztWNG2` 为 `Ready`；精确 URL `https://zhuxi-v2-53ozp7dj4-zhuxishe-6227s-projects.vercel.app` 上，普通管理员访问剧本、取消申请、成员目录和成员 360 均为 200。按该 deployment ID 过滤的运行日志为 Warning 0、Error 0、Fatal 0，且没有 `42501`、`PGRST` 或 500。最终 commit 的新 deployment ID、URL 与日志扫描保存在当次发布证据中，不把会变化的运行态标识固化为迁移契约。
- 2026-09-01 Production 首批 Storage/基线迁移成功后，成员主迁移首次执行因 Production 历史遗留的 `service_role DELETE` 表级授权触发 `MEMBER_MASTER_LEGACY_MUTATION_BOUNDARY_INVALID` 而整事务回滚；远端历史仍为 47、members 仍为 39，生命周期列、canonical legacy 列和角色表均不存在，确认没有半迁移。修正采用核心迁移确定性撤权加新 forward migration 双保险；不得删除断言或用 migration repair 掩盖本次失败。
- 同日修正版本经隔离 Preview 验证后，Production 六条核心迁移、第 8、9 条 forward migration 均按精确 dry-run 顺序成功。首次完整 postflight 进一步发现 1 条历史 LINE 成员处于 `complete` 但缺少 `submitted_at`；没有直接手工改数，而是新增 `20260831164143`，先在 Preview 单独验证，再在 Production 以既有 `updated_at` 回填并由成员审计触发器生成 1 条中文原因记录。最终 Production 迁移历史 56、Auth 33、members 175（linked 33/accountless 142）、legacy 119、Auth 缺档 0、legacy 缺 canonical 0、提交时间缺口 0；完整加密 postflight SHA-256 为 `2ffa0ff1a80005e1082661e91ec02ae6af3a0f85ca9a477b263b2777f50d4326`，返回 `PASS`（7/34/14/27），最终 dry-run 为 up to date。
- `a62e64f` 首次上线后，已批准玩家访问 Production `/app` 暴露 SQLSTATE `25006`：`get_my_profile_summary` 是只读 RPC，但其授权辅助函数执行了 `FOR KEY SHARE`。`20260831234821` 改用与匿名化/建档相同用户键的 shared advisory transaction lock；该锁先由自动回滚的 Production `READ ONLY` 探针确认可用，再在隔离 Preview 应用并通过 postflight，最后单独应用 Production。修复后 Production 迁移历史 57、dry-run up to date、postflight 继续 `PASS`（7/34/14/27）；真实已批准成员的只读资料 RPC、社区授权及全新浏览器标签页 `/app` 均通过，未再出现错误面板或新控制台错误。
- 尚未在 Preview 执行匿名化、Auth 删除、并发超级管理员降级等破坏性/高风险完整矩阵。Production 的实时迁移历史、postflight、应用部署与日志属于每次发布的动态证据，不在本手册中固化为“已可合并”；任何 release 都必须重新完成本节门禁。

## 面试前生日与教育必填增量（2026-10-07）

`20261006150631_preinterview_birth_date.sql` 新增可空的 `member_identity.birth_date`（DATE）和 `legacy_age_range`（TEXT）。不根据历史年龄段猜生日，不批量改写旧资料；首次补生日时保存原年龄段，再按日本日期计算兼容的 `age_range`。生日不向公开社区资料开放。后台历史资料仍可不填生日、学校或学位；已经提交的申请不要求重新填写。

网站面试前表第一步要求有效生日（1900-01-01 至日本当天），第二步要求学校和既有学位选项。前端、Server Action 和 RPC 均校验；未完成的旧草稿回到缺失必填项所在步骤。数据库保留现有权限、昵称、会员编号、审计和账号匿名化逻辑。年龄段只读展示按生日实时计算，写入时同步兼容字段。

发布前运行本次 PGlite 隔离检查、单元测试、TypeScript、ESLint、生产构建及手机/桌面日期选择交互检查。迁移使用独立 workdir 拉取生产迁移历史，只追加本条，dry-run 必须仅列出本条；执行 `supabase/audits/preinterview-birth-date-postflight.sql`，比对旧资料汇总校验值后，推送本次文件并核对 Vercel Production 对应 commit。禁止从含其他任务未提交内容的目录手动部署。

## 现有玩家生日补填通知

`20261006165804_birthday_completion_campaign.sql` 只增加独立补填能力与私有受众表，不发送通知、不修改既有资料或注册规则。先应用该迁移、验证 `/app/profile/birthday` 上线，再执行 `supabase/audits/birthday-completion-dispatch.sql`。该脚本在同一事务内冻结当时 active、approved、current、player、已绑定账号、有基础资料且未填生日的受众并发送一条铃铛通知；永久单例标记保证重复执行不扩大名单、不重复发送，通知到期清理也不会丢失补填资格。

专用 RPC 只允许受众本人补填空生日，不检查学校、昵称或学位。已有日期只允许相同值幂等重试；如需更正仍走后台。现有日期触发器更新 `age_range` 并保留历史值，补齐后提醒标记已读，身份变更写入原有审计。后续注册不加入这次受众、不触发额外提示。先运行 `supabase/audits/birthday-completion-pglite.mjs` 与已有生日验证，再执行只读 postflight，并分别核对推送、Production 部署与实际通知发送状态。

安全检查：两个公开 RPC 为受控的 `SECURITY DEFINER` 入口，Supabase Advisor 会分别给出 `authenticated_security_definer_function_executable` 提醒。这是允许已登录受众读取／补填本人生日所需的显式授权；匿名角色无执行权限，私有受众表无客户端访问权限，RPC 内重新验证 `auth.uid()`、账号状态、成员类型、受众资格并锁定本人记录。通过 postflight 检查实际权限，PGlite 覆盖无资格、匿名及跨人访问，禁止为消除提醒而开放资料表直接写入。


## 相册和头像大图上传发布

`20261009161042_community_direct_image_uploads.sql` 为相册及头像增加私密原片临时存储、仅服务端可调用的上传会话与清理流程。原片上限 20 MiB、像素上限 6000 万，正式展示照片继续使用压缩 WebP。先在隔离数据库验证迁移及权限，再于隔离 workdir 获取正式历史并仅应用本条增量；确认私密桶、RPC ACL 和清理约束后发布应用。旧 multipart 接口保留 4 MiB 兼容上限，页面操作及一次选择 9 张的行为保持不变。验证原片直传、处理、重复完成、取消、中断恢复、头像预览及既有照片读取。

## 匹配管理活动安全删除

`20261010101614_matching_round_soft_delete.sql` 仅增加删除标记、超级管理员专用原子操作及旧入口保护。删除需输入完整名称并核对编辑版本；已有匹配会话、任何评分或举报时拒绝。允许删除空草稿及只有报名／互评名册的活动，关闭收集与互评并保留原记录，正常后台、玩家参与入口与小程序不再展示，页面不提供恢复。原有成员匿名化仍可清除被保留回答中的隐私。

发布前运行 `supabase/audits/matching-round-delete-pglite.mjs` 和应用测试。发布采用独立 workdir 拉取 Production 迁移历史，只追加本条，dry-run 仅列出本条后执行；应用后运行 `supabase/audits/matching-round-delete-postflight.sql` 的只读结构校验，并核对既有活动没有被删除。确认 GitHub CI、Vercel Production 与本次 commit 一致，再在实际编辑页面检查确认名称、取消操作及已有匹配的禁止状态。删除功能发布不等于删除真实活动；删除操作由管理员另行确认。

安全检查：公开删除 RPC 为 `SECURITY INVOKER`，内部私有实现使用 `SECURITY DEFINER` 完成权限复验和原子更新。Advisor 会对私有实现的 authenticated 执行权限给出 `authenticated_security_definer_function_executable` 提醒；该授权用于公开包装函数调用，不代表普通用户可以删除。实现重新验证当前有效超级管理员、锁定操作者与轮次、核对名称和版本，且 anon、service role 无执行权限，客户端无表级 DELETE 权限。通过 postflight 和角色测试核验，不为消除提醒而放宽表权限。


## 删除审计与垃圾箱

`20261010104253_matching_round_deletion_audit_trash.sql` 增加私有不可变删除快照和超级管理员专用分页查询。删除弹窗展示登录账号，要求填写执行人姓名和删除原因；Server Action 重新核对当前登录账号，数据库记录真实账号与服务器删除时间。旧三参数删除 RPC 拒绝缺少审计信息的请求，新操作原子写入审计并保留原有匹配、评分与举报保护。重复提交不会覆盖原日志；已删除的旧活动不伪造姓名、原因或账号，垃圾箱明确显示旧版未记录。

垃圾箱仅返回活动名称、用途、原活动日期、收集截止时间、删除时间、删除时账号、填写姓名和原因，不返回玩家或报名答案。普通管理员、玩家、匿名及 service role 不能读取审计表或执行垃圾箱 RPC。页面按日本时间显示，每页十条；不增加恢复、永久清空或旧活动编辑入口。迁移前后比对真实活动与旧删除记录，使用事务内虚构活动验证新删除和日志并回滚，发布后检查弹窗与垃圾箱。


### 管理员补录恢复已取消报名

`20261010114440_restore_cancelled_attendance_registration.sql` 只在管理员明确选择成员并保存固定活动互评名册时，恢复该成员原报名的取消状态；保留报名编号、原答案与创建时间，并记录恢复原因。已取消的旧名册成员默认不勾选，防止保存其他调整时意外恢复；玩家自行取消、失效账号限制、互评开放时间及无效评分均沿用原规则。迁移本身不恢复任何历史报名。

发布前运行 `node supabase/audits/flexible-registration-pglite.mjs`；发布后运行 `supabase/audits/restore-cancelled-attendance-postflight.sql`。新迁移须在已核对的正式库迁移历史上单独 dry-run 后发布；不修复或重写既有迁移历史。


### 报名自动纳入活动互评名册

`20261010123021_automatic_registration_review_roster.sql` 为固定活动报名增加默认开启的自动入册设置。已配置互评的活动会补入缺失的有效报名成员；后续报名在同一事务内入册。仅新增缺失行，不覆盖管理员明确移除的成员、不恢复已取消报名，不改互评启用状态、开放时间、既有评分或玩家界面。关闭自动纳入后保留现有名单，后续报名改为手动确认；重新开启会补齐缺失的有效报名。

自动模式可在尚无报名时配置并启用，实际评分仍要求双方有效入册、启用互评且处于开放时间内；匹配问卷沿用原手动名册规则。自动入册记录审计并递增配置版本；已入册成员取消或重新报名同样使旧版本失效，防止旧名单覆盖最新报名状态。六参数设置 RPC 保留兼容，新七参数 RPC 显式保存自动开关。

发布前运行扩展后的 `supabase/audits/flexible-registration-pglite.mjs`，比对已有报名、取消状态和评分；仅通过隔离 workdir 应用此增量。发布后执行 `supabase/audits/automatic-registration-review-roster-postflight.sql`，用事务回滚的虚构活动验证 authenticated 管理员与玩家路径，确认默认开启不会提前开放互评，再核对实际部署页面。

安全检查：七参数设置 RPC 沿用原受控管理员入口模式，仅 authenticated 获授执行权限，并在私有实现内重新核验有效管理员身份、操作理由和版本。新增一条预期的 `authenticated_security_definer_function_executable` Advisor 提醒；普通玩家、匿名及 service role 拒绝用例通过，私有表与辅助函数不向 API 角色开放。


## 匹配报名前资料检查

`20261022162627_matching_profile_readiness.sql` 统一三项资料完成标准并在数据库强制 matching 报名门槛；只检查用户已绑定版本的必填题，保留有效历史答卷及重测前结果。管理员代报名同样检查，服务端历史导入及原取消流程保持可用。发布顺序、验收范围与测试命令见 [匹配报名资料检查](./matching-profile-readiness.md)。


## 匹配轮次答卷并发保护增量发布

`20261022175617_matching_survey_submission_concurrency.sql` 新增匹配问卷本人保存、超级管理员更新的 compare-and-save RPC，按加载时的答卷 ID 与精确 `updated_at` 原子比对；首提只允许创建，不再覆盖已有答卷。匹配专属 restrictive UPDATE policy 拦截绕过 RPC 的 Data API 覆盖，普通活动 registration 操作、服务端历史导入与 owner 执行的隐私清理不受此策略限制。匹配答卷更新戳在既有触发器之后单调递增；迁移本身不改写历史答卷、题目、选项、必填配置或面试前信息表。

收集时间后匹配的轮次在收集已开始后即可运行，运行后保持 `open`，继续接收截止时间内的新答卷及修改；到期后可直接运行，无需先手动截止，但不会延长收集期限。已手动截止的轮次仍沿用运行后转为 `matched` 的规则。每次运行读取当次答卷、创建独立的草稿会话，不覆盖其他会话或自动发布结果；会话详情和导出沿用读取最新答卷的行为，多草稿的重复发布与历史输入快照规则留待后续匹配和发布流程完善。运行期间状态、收集时间或删除状态变化时，沿用结果撤回补偿。

发布时先应用该单条迁移，再部署对应应用；已打开的旧页面可能需要刷新后重试，但不能覆盖较新答卷。不得重放整套历史 migration。`supabase/audits/matching-survey-concurrency-pglite.mjs` 使用隔离 PostgreSQL 验证真实 RPC、RLS、现有答案/资料完成/审计 guard、版本冲突、deadline、回执及 registration 路径；完整资料完成判定由既有 `matching-profile-readiness-pglite.mjs` 另行覆盖。部署后只读核对新增 RPC、最小 ACL、restrictive policy 和时间戳 trigger，并比对问卷定义及历史答卷摘要未发生部署性改写。


`20261022180705_isolate_matching_submission_guard.sql` 将上述迁移新增的三个实现函数移至非 Data API schema `matching_submission_guard`。生产的既有 `private` schema 已暴露给 PostgREST，因此不能仅凭 schema 名称认定其非公开。该补充迁移保留函数 OID、实现、权限及时间戳 trigger 绑定，只更新两个既有 public invoker wrapper 的内部调用路径；API 名字、签名和前端不变，不更改全局 exposed schemas 或旧模块。新 schema 由 postgres 拥有，仅授予 authenticated USAGE，不授予 CREATE，也不向 PUBLIC、anon、service_role 授权。全新环境按顺序应用两条，已应用第一条的环境只应用补充迁移；生产 advisors 应确认本次新增的 exposed definer 告警消失。只读 postflight 文件为 `supabase/audits/matching-survey-concurrency-postflight.sql`。


## 可登录测试账号池

新增 `20261025041723_replace_legacy_test_import_pool.sql` 与 `20261025041806_test_account_pool_isolation.sql`。前者只安装固定旧27人的受控清理入口，部署时不删除任何数据；后者登记独立TST身份、测试轮次名单和统计/历史分域。执行及保护边界见 [测试账号池](test-account-pool.md)。正式站不得重放历史迁移，也不能把旧历史导入记录直接绑定Auth。

`20261025061614_isolate_test_pool_access_helpers.sql` 将测试轮次权限实现移至非API schema，保留既有RLS依赖OID和客户端invoker入口，收窄直接API暴露；不修改成员资料、测试白名单、评分或发布行为。


三池子结果编辑增加一条 migration（`20261025161221_matching_three_pool_board.sql`），仅新增原子草稿保存与布局审计，不改变自动算法、评分及发布规则。见[三池子结果编辑](matching-three-pool-board.md)。

双人池个人锁增加一条 migration（`20261025170225_matching_board_member_locks.sql`）。个人锁将成员保留在双人池，单锁允许拆对到待配对或更换搭档，原有效配对双方都锁定才固定其原配对；整组锁与发布规则独立保留。服务端生成固定审计理由，按请求编号幂等执行并保护当前版本；先应用增量迁移、运行 `supabase/audits/matching-board-member-lock-postflight.sql`，再部署应用。隔离回归使用 `supabase/audits/matching-board-member-lock-pglite.mjs`，不代表真实多连接压力验证。


多人本按时段人工分组增加 `20261027223546_matching_board_time_groups.sql`，仅扩展私有函数和分组布局，不改写既有数据。先核对依赖函数哈希、做单条迁移 dry-run，再执行新分组 postflight；保存、发布与回滚边界见[三池子结果编辑](matching-three-pool-board.md)。


测试轮次可单独开放给所有正常正式玩家，增量迁移 `20261028134535_test_round_formal_player_access.sql` 只安装非公开范围设置与数据库操作者审计，不自动开放轮次。配置激活是另一步有明确目标与理由的操作，见[测试账号池](test-account-pool.md#按轮次开放给正常正式玩家)。


参与范围后台管理新增 `20261028163133_round_audience_admin.sql`，安装受控管理员读取、超级管理员原子保存及本人回执，不自动修改现有轮次范围。名单与模式同时保存，已有参与者的历史访问受保护；验收与入口见[测试账号池](test-account-pool.md#后台参与范围管理)。

4–6人分组新增 `20261030103412_matching_board_small_groups.sql`，在既有三池布局保存明确的小组类型，核验4–6人数、保留标记、发布与隐私清理。迁移不改写现有匹配结果，原普通时间组仍至少3人。前后验收与应用顺序见[三池子结果编辑](matching-three-pool-board.md#4–6人分组建议)。

人工建组、人工人数调整与未匹配工作人员留言新增 `20261103121145_matching_board_manual_groups_messages.sql`，仅扩展结构、保存及发布校验，不回填现有活动、报名或匹配结果。先完成单条迁移演练及独立 postflight，再发布应用；见[三池子结果编辑](matching-three-pool-board.md#人工建组与工作人员留言)。

逐人未匹配留言增加 `20261103145800_matching_board_personal_unmatched_messages.sql`，只安装草稿校验、私有发布名单留言列与冻结／隐私保护，不回填现有留言或更改真实结果。先演练该迁移并运行个人留言 postflight，再部署应用。见[三池子结果编辑](matching-three-pool-board.md#逐人未匹配留言)。


活动结束后的报名评分要求新增 `20261105095725_registration_review_gate.sql`，两类活动逐场核对本人评分，支持截止后补评及管理员逐人逐场免除；不撤销既有报名。历史范围仅绑定 2026-11-04 至 2026-11-17 的“竹溪社11月匹配活动”，其余旧活动不追溯。首次发布的新活动自动纳入。实现与本地验证、后续发布前的唯一活动核对见[报名评分要求](registration-review-gate.md)。2026-11-05 已获用户授权应用本条 Production 迁移，依赖、范围、权限和业务摘要后验通过；应用随对应主分支提交发布。


## 活动版本隔离与后台长期合拍分试算

新增迁移 `20261123103221_unified_peer_confirmation_and_requests.sql` 为新建活动记录实际互动确认和人工处理的不再匹配申请。此前创建的活动继续使用创建时的评分版本。

新增 `20261117090302_unified_activity_peer_scores.sql`。迁移时所有存量活动显式保留旧评价规则，新建活动采用统一单项评价；11 月匹配活动的旧入口、提交及结束后评价继续保留。新功能不覆盖前端运营合拍分，不转换旧五项评分。详见[统一活动评分与后台试算](unified-activity-peer-scores.md)。本次交付为本地实现、验证与代码推送，不能据此推断 Production 已应用此迁移。

后台「运营 → 合拍分数」的全员名单、成员明细与管理员只读查询使用增量 `20261118094142_admin_peer_score_directory.sql`，依赖已部署的 `20261117090302`。目录与成员 360 使用相同的有效单项评分口径。

`20261125094930_restrict_admin_peer_scores_to_super_admin.sql` 将合拍分数名单、详情和成员 360 的试算卡片限制为超级管理员访问。三个数据读取入口均在数据库内校验角色。

大型活动详情页的封面比例由 `20261123123206_large_activity_cover_aspect_ratio.sql` 保存。新增字段默认竖版 3:4，已有活动沿用现有图片，前端按所选比例裁切。

`20261223120000_activity_satisfaction.sql` 为此后新建的活动增加活动满意度（1–5 星，选填）和匹配活动的“未成行”申报。此前创建的活动（含草稿）保持原样，不改写任何评分、设置或报名评分要求。先部署网页，再应用迁移。详见[活动满意度与未成行申报](activity-satisfaction.md)。

`20261223180000_activity_satisfaction_admin_views.sql` 为后台增加跨活动的未成行申报列表、待确认数量和活动满意度总览，只新增读取入口，不改玩家数据和规则。同样先部署网页，再应用迁移。

`20261225120000_matching_review_group_scope.sql` 将统一互评的匹配活动（包括迁移时已开放的场次）改为只能评价、举报和申请不再匹配自己的搭档或同组成员，临时补录的成员除外。大型活动和旧五项互评不变，不改写任何已有记录。先部署网页，再应用迁移。详见[统一活动评分](unified-activity-peer-scores.md)。

`20261225140000_matching_review_scope_speed.sql` 只改上一条迁移的读取方式：先一次取得玩家自己的可评名单，再检查资格。规则、权限和已有记录不变，不需要同时部署网页。

`20261201165101_matching_result_captains.sql` 为匹配结果增加可选队长。应用迁移后，看板可指定或清除队长，已发布的分组也可单独换人。旧结果默认无队长。

合拍分公开相关的两条迁移为 `20261226062214_peer_publications.sql`、`20261226062343_peer_publication_schedule.sql`。发布、定时核对与应急步骤见[合拍分发布说明](peer-publications.md)。

`20261226073624_admin_peer_participation.sql` 为合拍分数后台新增活动参与数和排序，详见[合拍分发布说明](peer-publications.md)。

`20261226083226_player_participation_count.sql` 将玩家端活动次数和本人最近活动改为后台「活动参与数」口径，保留受评活动数和分数规则。见[合拍分发布说明](peer-publications.md)。
