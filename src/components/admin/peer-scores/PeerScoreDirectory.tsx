import Link from "next/link"
import { ArrowRight, ChevronLeft, ChevronRight, Search } from "lucide-react"
import { formatAdminDateTime } from "@/lib/admin-datetime"
import { MODE_LABELS, PARTICIPATION_COUNT_HELP, publicationLabel, RATED_ACTIVITY_COUNT_HELP } from "@/lib/member-master/peer-publication"
import { PEER_SCORE_STATUS_LABELS, PUBLICATION_FILTERS, peerScoreDirectoryHref } from "@/lib/member-master/peer-score-directory-controls"
import type { MemberPeerScoreDirectoryResult, PeerScoreDirectoryControls, PeerScoreDirectoryMember, PeerScoreDirectorySort } from "@/types/member-peer-score-directory"
import { PeerScoreColumnHeader } from "./PeerScoreColumnHeader"

const INPUT_CLASS = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
const LINK_CLASS = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
const ROW_COLUMNS = "lg:grid-cols-[minmax(0,1fr)_4rem_3rem_5.5rem_5.5rem_4.5rem_6rem_7.5rem]"
const COLUMNS = [
  ["score", "实时分"], ["reviewer_count", "人数"], ["activity_count", "受评活动数"], ["participation_count", "活动参与数"],
  ["review_count", "有效条数"], ["sample_status", "样本状态"], ["latest_review_at", "最近收到评分"],
] as const satisfies ReadonlyArray<readonly [PeerScoreDirectorySort, string]>

export function PeerScoreDirectory({ result, controls, canSearchMemberNumber }: {
  result: MemberPeerScoreDirectoryResult | { status: "error" }
  controls: PeerScoreDirectoryControls
  canSearchMemberNumber: boolean
}) {
  const data = result.status === "ready" ? result.data : null
  const canNumber = data?.canViewMemberNumber ?? canSearchMemberNumber
  const legacy = data?.members.some(member => member.participationCount === undefined)
  const countSort = controls.sort === "activity_count" || controls.sort === "participation_count"
  const instructions = (
    <div className="space-y-1.5 px-1">
      <p className="text-sm leading-6 text-muted-foreground">成员姓名下方显示玩家端当前状态。点击成员可查看调整记录、手动指定分数或暂停公开。</p>
      <p className="text-xs leading-5 text-muted-foreground">{RATED_ACTIVITY_COUNT_HELP}累计至少 2 位评价人、3 场受评活动后，系统每天于日本时间 03:00 更新自动分。</p>
      <p className="text-xs leading-5 text-muted-foreground">{PARTICIPATION_COUNT_HELP}</p>
    </div>
  )
  return <div className="mx-auto w-full min-w-0 max-w-7xl space-y-4 p-3 sm:space-y-5 sm:p-6">
    <div className="hidden lg:block">{instructions}</div>
    <details className="space-y-2 text-sm lg:hidden">
      <summary className="cursor-pointer px-1 py-1 font-medium text-primary">受评活动数与活动参与数怎么算？</summary>
      {instructions}
    </details>
    <form action="/admin/peer-scores" method="get" aria-label="搜索合拍分数名单" className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4">
      <label className="min-w-0 grow basis-56 text-xs font-medium text-muted-foreground"><span className="mb-1.5 block">搜索成员</span><span className="relative block"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 size-4" /><input key={controls.search} name="search" type="search" defaultValue={controls.search} maxLength={100} placeholder={canNumber ? "姓名、昵称或会员编号" : "姓名或昵称"} className={`${INPUT_CLASS} pl-9`} /></span></label>
      <label className="min-w-0 basis-44 grow text-xs font-medium text-muted-foreground sm:grow-0">
        <span className="mb-1.5 block">玩家端展示</span>
        <select key={controls.publication} name="publication" defaultValue={controls.publication} className={INPUT_CLASS}>
          {PUBLICATION_FILTERS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {controls.status !== "all" && <input type="hidden" name="status" value={controls.status} />}
      {controls.reviewWindow !== "all" && <input type="hidden" name="window" value={controls.reviewWindow} />}
      {controls.sort !== "latest_review_at" && <input type="hidden" name="sort" value={controls.sort} />}
      {controls.direction === "asc" && <input type="hidden" name="direction" value="asc" />}
      <div className="flex gap-2"><button type="submit" className="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">查询</button><Link href="/admin/peer-scores" className={LINK_CLASS}>重置</Link></div>
    </form>

    {result.status === "unavailable" ? <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">合拍分数名单暂未配置，待后台数据功能就绪后可查看。现有成员资料和评分记录不受影响。</p> : null}
    {result.status === "error" ? <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950"><p>合拍分数名单读取失败，请稍后重试。这不表示没有成员或评价。</p><Link href={peerScoreDirectoryHref(controls, controls.page)} className="mt-2 inline-flex min-h-10 items-center font-medium underline underline-offset-4">重新读取名单</Link></div> : null}
    {data ? <>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm"><p>共 <strong className="tabular-nums">{data.total}</strong> 位成员</p><p className="text-xs text-muted-foreground">{countSort
        ? `${controls.sort === "activity_count" ? "受评活动数" : "活动参与数"} · ${controls.direction === "asc" ? "从少到多" : "从多到少"}`
        : controls.sort === "sample_status" && controls.direction === "asc" ? "暂无有效评分的成员排在前面" : "暂无有效评分的成员排在后面"}</p></div>
      <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
        <div role="group" aria-label="按列排序和筛选" className={`grid grid-cols-2 items-center gap-1.5 border-b border-border bg-muted/30 px-2 py-2 text-xs sm:grid-cols-4 lg:px-3 font-medium text-muted-foreground lg:gap-x-1.5 xl:gap-x-3 ${ROW_COLUMNS}`}>
          <span className="hidden lg:block">成员 · 昵称{data.canViewMemberNumber ? " · 编号" : ""}</span>
          {COLUMNS.map(([column, label]) => column === "participation_count" && legacy
            ? <span key={column} className="px-1 text-center" title="参与统计尚未配置">{label} —</span>
            : <PeerScoreColumnHeader key={column} column={column} label={label} controls={controls} />)}
        </div>
        {data.members.length ? <ul className="divide-y divide-border" aria-label="合拍分数成员名单">{data.members.map((member) => <PeerScoreMemberRow key={member.memberId} member={member} sort={controls.sort} canViewMemberNumber={data.canViewMemberNumber} />)}</ul>
          : <div className="px-4 py-12 text-center"><p className="font-medium">没有符合条件的成员</p><p className="mt-2 text-sm text-muted-foreground">可调整搜索词、玩家端展示、样本状态或评分时间。</p></div>}
      </div>
      <DirectoryPagination total={data.total} page={data.page} pageSize={data.pageSize} controls={controls} />
    </> : null}
  </div>
}

function PeerScoreMemberRow({ member, sort, canViewMemberNumber }: { member: PeerScoreDirectoryMember; sort: PeerScoreDirectorySort; canViewMemberNumber: boolean }) {
  const href = `/admin/peer-scores/${encodeURIComponent(member.memberId)}`
  return <li className="min-w-0">
    <Link href={href} aria-label={`查看${member.fullName}的合拍分数详情`} className={`group grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-3 transition-colors hover:bg-primary/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary lg:gap-x-1.5 lg:py-2.5 xl:gap-x-3 ${ROW_COLUMNS}`}>
      <div className="min-w-0">
        <p className="break-words text-sm font-semibold text-primary group-hover:underline">{member.fullName}<ArrowRight aria-hidden="true" className="ml-1 inline-block size-3.5 align-text-bottom" /></p>
        {member.nickname || canViewMemberNumber ? <p className="mt-0.5 flex flex-wrap gap-x-2 break-words text-xs leading-5 text-muted-foreground">{member.nickname ? <span>昵称：{member.nickname}</span> : null}{canViewMemberNumber ? <span>会员编号：{member.memberNumber || "未分配"}</span> : null}</p> : null}
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs leading-5">
          <span className="text-muted-foreground">玩家端</span>
          <span className="font-medium tabular-nums">{member.publication ? publicationLabel(member.publication) : "暂不可用"}</span>
          {member.publication && member.publication.mode !== "auto" && <span className="rounded bg-secondary px-1.5 text-secondary-foreground">{MODE_LABELS[member.publication.mode]}</span>}
        </p>
      </div>
      <p className="text-right text-lg font-semibold tabular-nums text-primary lg:text-center"><span className="block text-xs font-normal text-muted-foreground lg:sr-only">实时分</span>{member.score === null ? "—" : member.score.toFixed(1)}</p>
      <dl className="col-span-2 grid grid-cols-[.7fr_1fr_1fr_.85fr] gap-y-2 text-center text-xs lg:contents">
        <Stat label="人数" value={member.reviewerCount} unit="人" />
        <Stat label="受评活动数" value={member.activityCount} unit="场" selected={sort === "activity_count"} />
        <Stat label="活动参与数" value={member.participationCount} unit="场" selected={sort === "participation_count"} />
        <Stat label="有效条数" value={member.reviewCount} unit="条" />
      </dl>
      <div className="col-span-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 lg:contents">
        <div className="text-xs lg:text-center"><span className="sr-only">样本状态</span><span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${member.sampleStatus === "ready" ? "bg-emerald-50 text-emerald-800" : member.sampleStatus === "accumulating" ? "bg-amber-50 text-amber-800" : "bg-muted text-muted-foreground"}`}>{PEER_SCORE_STATUS_LABELS[member.sampleStatus]}</span></div>
        <p className="text-xs leading-5 text-muted-foreground lg:text-right"><span className="lg:sr-only">最近收到评分：</span>{formatAdminDateTime(member.latestReviewAt, "暂无")}</p>
      </div>
    </Link>
  </li>
}

function Stat({ label, value, unit, selected }: { label: string; value?: number; unit: string; selected?: boolean }) {
  return <div className="min-w-0 text-center">
    <dt className="text-[11px] leading-5 text-muted-foreground lg:sr-only">{label}</dt>
    <dd className={`text-sm tabular-nums ${selected ? "font-semibold text-primary" : "font-medium"}`}>
      {value === undefined ? "—" : <>{value}<span className="ml-0.5 text-xs font-normal text-muted-foreground lg:sr-only">{unit}</span></>}
    </dd>
  </div>
}

function DirectoryPagination({ total, page, pageSize, controls }: { total: number; page: number; pageSize: number; controls: PeerScoreDirectoryControls }) {
  const totalPages = Math.ceil(total / pageSize)
  if (totalPages <= 1) return null
  return <nav aria-label="合拍分数名单分页" className="flex flex-col items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-sm sm:flex-row">
    <p className="text-muted-foreground">第 {page} / {totalPages} 页 · 每页 {pageSize} 人</p>
    <div className="flex flex-wrap justify-center gap-2">
      {page > 1 ? <Link href={peerScoreDirectoryHref(controls, page - 1)} className={LINK_CLASS}><ChevronLeft className="size-4" aria-hidden="true" />上一页</Link> : <span aria-disabled="true" className={`${LINK_CLASS} opacity-40`}><ChevronLeft className="size-4" aria-hidden="true" />上一页</span>}
      {page < totalPages ? <Link href={peerScoreDirectoryHref(controls, page + 1)} className={LINK_CLASS}>下一页<ChevronRight className="size-4" aria-hidden="true" /></Link> : <span aria-disabled="true" className={`${LINK_CLASS} opacity-40`}>下一页<ChevronRight className="size-4" aria-hidden="true" /></span>}
    </div>
  </nav>
}
