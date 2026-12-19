import Link from "next/link"
import { ArrowUpRight, Clock, FilePenLine, EyeOff, UserCheck, UserMinus, UserX, Users } from "lucide-react"
import type { DashboardStats } from "@/lib/queries/admin"

const cards = [
  { key: "total", label: "正常注册账号", icon: Users, href: "/admin/members" },
  { key: "approved", label: "已通过", icon: UserCheck, href: "/admin/members?status=approved" },
  { key: "pending", label: "待处理申请", icon: Clock, href: "/admin/members/pending" },
  { key: "unsubmitted", label: "尚未提交资料", icon: FilePenLine, href: "/admin/members?status=unsubmitted" },
  { key: "ignored", label: "已忽略", icon: EyeOff, href: "/admin/members?status=ignored" },
  { key: "rejected", label: "已拒绝", icon: UserX, href: "/admin/members?status=rejected" },
  { key: "inactive", label: "非活动", icon: UserMinus, href: "/admin/members?status=inactive" },
] as const

export function MemberReviewMetrics({ stats }: { stats: DashboardStats | null }) {
  return (
    <section aria-label="成员申请统计" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="font-semibold">成员申请</h3>
        <p className="text-xs leading-5 text-muted-foreground">按账号计数。仅统计当前正常账号，排除测试账号。尚未提交资料含未填写和填写中。</p>
      </div>
      {!stats && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">申请统计读取失败，请刷新后重试。仍可点击下方卡片查看名单。</p>}
      <div className={`grid grid-cols-2 gap-3 md:grid-cols-3 ${stats?.inactive ? "2xl:grid-cols-7" : "2xl:grid-cols-6"}`}>
        {cards.map(({ key, label, icon: Icon, href }) => key === "inactive" && !stats?.inactive ? null : (
          <Link key={key} href={href}
            className="group rounded-xl bg-card p-4 shadow-soft ring-1 ring-transparent hover:ring-primary/20 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <Icon aria-hidden="true" className="size-4 shrink-0 text-primary" />
              {label}
              <ArrowUpRight aria-hidden="true" className="ml-auto size-4 shrink-0 group-hover:text-primary" />
            </span>
            <strong className={`mt-3 block text-3xl leading-none tabular-nums ${key === "pending" ? "text-gold" : "text-foreground"}`}>
              {stats ? stats[key] : "—"}
            </strong>
          </Link>
        ))}
      </div>
    </section>
  )
}
